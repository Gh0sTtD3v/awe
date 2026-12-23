/**
 * The avatar picker (P): a local-only "staging" avatar stands where the player
 * is, wrapped in mist, with the camera in front of it. Browsing swaps the
 * staging model only; nothing reaches the server until "Use". Closing puts
 * everything back as it was.
 */

import type { Room } from "@colyseus/sdk";
import { Camera, type AvatarComponent, type Space } from "@oncyberio/engine";
import { Quaternion, Vector3, type Object3D } from "three";
import { AVATAR_SCALE_STEP, avatarOrDefault, clampAvatarScale } from "../../shared/avatar-catalog";
import { AVATAR_SELECT_MESSAGE, type AvatarSelectMessage } from "../../shared/messages";
import { AvatarHologram } from "./avatar-hologram";
import { AvatarMist } from "./avatar-mist";
import {
  avatarCooldownLeft,
  avatarStore,
  pickerOrder,
  rememberAvatar,
  startAvatarCooldown,
  updatePicker,
} from "./avatar-store";

/**
 * Framing, as multiples of the preview's height: camera distance, eye height
 * and the point looked at. Avatars differ a lot in size, so it is measured.
 */
const CAMERA_DISTANCE = 1.55;
const CAMERA_HEIGHT = 0.62;
const LOOK_HEIGHT = 0.5;
/** Used until the preview can be measured. */
const FALLBACK_HEIGHT = 1.8;
/**
 * The camera frames the model as if it were this much bigger than at 100%:
 * room for the largest size, and the framing doesn't follow the chosen size,
 * so smaller and taller really look it.
 */
const FRAME_SCALE = 1.1;
/** VRMs face the opposite way to the angle the mover uses. */
const MODEL_FORWARD = Math.PI;
/** How fast the camera eases into place (per second). */
const CAMERA_EASE = 6;
/** Radians of turn per pixel dragged. */
const DRAG_TURN = 0.01;
/** Idle preview slowly turns back to face the camera after a drag (per second). */
const TURN_BACK = 1.5;

const cameraTarget = new Vector3();

export interface AvatarPickerHost {
  space: Space;
  room: Room<any>;
  /** The real player avatar. */
  player: AvatarComponent;
  /** Hand the controls and camera over to the picker, or take them back. */
  setControlsSuspended(suspended: boolean): void;
}

/**
 * An avatar's three.js model. Avatars animate on the CPU here, so it is a
 * real scene graph (kept by the engine outside the component itself).
 */
function modelOf(avatar: AvatarComponent | null): Object3D | null {
  return ((avatar as any)?._avatar?.vrm?.highQualityMeshes as Object3D | undefined) ?? null;
}

export class AvatarPicker {
  private stage: AvatarComponent | null = null;
  private mist: AvatarMist | null = null;
  /** Mists still fading out after a close. */
  private fading: AvatarMist[] = [];
  private host: AvatarPickerHost | null = null;
  /** Bumped on every open/close, so a slow open can tell it was cancelled. */
  private session = 0;
  /** The model on (or being loaded onto) the staging avatar. */
  private shownId: string | null = null;
  private swapping = false;
  private savedCamera: { position: Vector3; quaternion: Quaternion } | null = null;
  private facing = 0;
  /** Height of the preview model at 100% (m). */
  private height = FALLBACK_HEIGHT;
  private turn = 0;
  private dragging = false;
  private prefetched = new Set<string>();
  /** The real avatar's model while hidden, with each mesh's own visibility to give back. */
  private hidden: { model: Object3D; meshes: Map<Object3D, boolean> } | null = null;
  /** Locked avatars are previewed as a hologram: look, but not yours yet. */
  private hologram = new AvatarHologram();

  get isOpen(): boolean {
    return avatarStore.state.picker.open;
  }

  async open(host: AvatarPickerHost): Promise<void> {
    if (this.isOpen) return;
    const session = ++this.session;
    this.host = host;

    const { player, space } = host;
    const { currentId, currentScale } = avatarStore.state;
    updatePicker({ open: true, stagedId: currentId, stagedScale: currentScale, loading: true, error: null });

    host.setControlsSuspended(true);
    try {
      document.exitPointerLock();
    } catch {
      // ignore
    }

    const camera = Camera.current;
    this.savedCamera = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };

    // Face the preview towards where the camera was, so it turns to the player.
    const at = player.position;
    this.facing = Math.atan2(camera.position.x - at.x, camera.position.z - at.z);
    this.turn = 0;

    this.mist = new AvatarMist();
    if (player.parent) this.mist.place(player.parent, at);

    const entry = avatarOrDefault(avatarStore.state.catalog, currentId);
    const stage = (await space.components.create({
      type: "avatar",
      // One per opening: a slow load from a previous opening may still be in flight.
      id: `avatar-picker-stage-${session}`,
      name: "Avatar preview",
      url: entry.url,
      urlCompressed: entry.urlCompressed ?? undefined,
      position: { x: at.x, y: at.y, z: at.z },
      rotation: { x: 0, y: this.facing + MODEL_FORWARD, z: 0 },
      scale: { x: currentScale, y: currentScale, z: currentScale },
      animation: "idle",
      useCpuAnimation: true,
      awaitAvatarLoading: true,
      opacity: 1,
      text: "",
      picture: "",
    } as any)) as unknown as AvatarComponent;

    if (session !== this.session) {
      stage.destroy();
      return;
    }
    this.stage = stage;
    this.shownId = entry.id;
    stage.play("idle", { fadeIn: 0, stopAll: true, persist: true });
    this.measure();
    // The real avatar stays where it is (others still see it), just not for us.
    this.hideRealAvatar();
    updatePicker({ loading: false });
    this.mist.setLoading(false);
    this.swapToStaged();
    this.prefetchAround(avatarStore.state.picker.stagedId);
  }

  /** Show `id` on the preview. Sends nothing. */
  preview(id: string): void {
    if (!this.isOpen || !avatarStore.state.catalog.some((a) => a.id === id)) return;
    updatePicker({ stagedId: id, error: null });
    this.swapToStaged();
    this.prefetchAround(id);
  }

  /** Move the selection along the strip: -1 left, +1 right. */
  step(delta: number): void {
    const order = pickerOrder(avatarStore.state);
    if (!order.length) return;
    const index = order.findIndex((a) => a.id === avatarStore.state.picker.stagedId);
    const next = order[(Math.max(0, index) + delta + order.length) % order.length];
    this.preview(next.id);
  }

  /** Show the preview at another size (clamped to the allowed range). Sends nothing. */
  setSize(scale: number): void {
    if (!this.isOpen) return;
    const next = clampAvatarScale(scale);
    updatePicker({ stagedScale: next });
    try {
      if (this.stage) this.stage.avatarScale = next;
    } catch {
      // Destroyed meanwhile.
    }
  }

  /** Grow (+1) or shrink (-1) the preview by one step. */
  resize(steps: number): void {
    this.setSize(avatarStore.state.picker.stagedScale + steps * AVATAR_SCALE_STEP);
  }

  /** Turn the preview by a drag of `dx` pixels. */
  drag(dx: number, active: boolean): void {
    this.dragging = active;
    this.turn += dx * DRAG_TURN;
  }

  /** Wear the staged avatar: the only thing that talks to the server. */
  confirm(): boolean {
    const { stagedId, stagedScale } = avatarStore.state.picker;
    const { unlocked, currentId, currentScale } = avatarStore.state;
    if (!this.isOpen || !this.host || !unlocked[stagedId]) return false;
    if (stagedId !== currentId || stagedScale !== currentScale) {
      // Cooling down after the last change: the button says how long.
      if (avatarCooldownLeft() > 0) return false;
      this.host.room.send(AVATAR_SELECT_MESSAGE, {
        avatarId: stagedId,
        scale: stagedScale,
      } satisfies AvatarSelectMessage);
      startAvatarCooldown();
    }
    rememberAvatar(stagedId, stagedScale);
    this.close();
    return true;
  }

  /** Leave without changing anything. */
  close(): void {
    if (!this.isOpen) return;
    this.session++;
    const host = this.host;
    this.host = null;

    this.hologram.clear();
    this.stage?.destroy();
    this.stage = null;
    this.shownId = null;
    this.swapping = false;
    if (this.mist) {
      this.mist.fadeOut();
      this.fading.push(this.mist);
      this.mist = null;
    }

    if (host) {
      this.showRealAvatar();
      const camera = Camera.current;
      if (this.savedCamera) {
        camera.position.copy(this.savedCamera.position);
        camera.quaternion.copy(this.savedCamera.quaternion);
      }
      host.setControlsSuspended(false);
    }
    this.savedCamera = null;
    updatePicker({ open: false, loading: false, error: null });
  }

  update(dt: number): void {
    this.fading = this.fading.filter((mist) => {
      if (mist.update(dt)) return true;
      mist.dispose();
      return false;
    });
    if (!this.isOpen || !this.host) return;
    this.mist?.update(dt);

    // Again every frame: the real avatar's model can be swapped while open
    // (logging in or out changes what it may wear).
    this.hideRealAvatar();

    const at = this.host.player.position;
    if (!this.dragging) this.turn -= this.turn * Math.min(1, dt * TURN_BACK);
    if (this.stage) {
      this.stage.position.set(at.x, at.y, at.z);
      this.stage.rotation.y = this.facing + MODEL_FORWARD + this.turn;
      this.updateHologram(dt);
    }

    // Ease the camera to the front of the preview.
    const camera = Camera.current;
    const h = this.height * FRAME_SCALE;
    cameraTarget.set(
      at.x + Math.sin(this.facing) * CAMERA_DISTANCE * h,
      at.y + CAMERA_HEIGHT * h,
      at.z + Math.cos(this.facing) * CAMERA_DISTANCE * h,
    );
    camera.position.lerp(cameraTarget, Math.min(1, dt * CAMERA_EASE));
    camera.lookAt(at.x, at.y + LOOK_HEIGHT * h, at.z);
  }

  dispose(): void {
    this.close();
    this.hologram.dispose();
    for (const mist of this.fading) mist.dispose();
    this.fading = [];
  }

  /**
   * Load the staged model onto the preview, one swap at a time: quick
   * scrolling skips straight to wherever the selection ends up.
   */
  private async swapToStaged(): Promise<void> {
    if (this.swapping) return;
    this.swapping = true;
    const session = this.session;
    try {
      for (;;) {
        const stage = this.stage;
        const wanted = avatarStore.state.picker.stagedId;
        if (!stage || session !== this.session || wanted === this.shownId) break;

        const entry = avatarOrDefault(avatarStore.state.catalog, wanted);
        this.shownId = entry.id;
        updatePicker({ loading: true });
        this.mist?.setLoading(true);
        // The outgoing model gets its own materials back before it is put away.
        this.hologram.clear();
        stage.setData({ url: entry.url, urlCompressed: entry.urlCompressed ?? undefined } as any);
        await (stage as any).whenVRMReady?.();
        if (session !== this.session) return;
        stage.play("idle", { fadeIn: 0, stopAll: true, persist: true });
        this.measure();
      }
    } finally {
      if (session === this.session) {
        this.swapping = false;
        updatePicker({ loading: false });
        this.mist?.setLoading(false);
      }
    }
  }

  /**
   * Hologram on while a locked avatar is on show, off otherwise. Checked every
   * frame, so it also follows access changing while open (logging in or out).
   */
  private updateHologram(dt: number): void {
    const model = this.swapping ? null : this.stageModel();
    const locked = !!this.shownId && !avatarStore.state.unlocked[this.shownId];
    if (model && locked) this.hologram.apply(model);
    else if (this.hologram.active && !this.swapping) this.hologram.clear();
    if (this.hologram.active) this.hologram.update(dt);
  }

  private stageModel(): Object3D | null {
    return modelOf(this.stage);
  }

  /**
   * Hide the real avatar's meshes, not the avatar: opacity is ignored by
   * models without see-through materials, and the engine shows the model's
   * root (and some of its parts) again as it renders. So every mesh, every
   * frame.
   */
  private hideRealAvatar(): void {
    const model = modelOf(this.host?.player ?? null);
    if (model !== (this.hidden?.model ?? null)) {
      this.showRealAvatar();
      if (!model) return;
      const meshes = new Map<Object3D, boolean>();
      model.traverse((child) => {
        if (child !== model && ((child as any).isMesh || (child as any).isSkinnedMesh)) meshes.set(child, child.visible);
      });
      this.hidden = { model, meshes };
    }
    for (const mesh of this.hidden?.meshes.keys() ?? []) mesh.visible = false;
  }

  private showRealAvatar(): void {
    for (const [mesh, visible] of this.hidden?.meshes ?? []) mesh.visible = visible;
    this.hidden = null;
  }

  /** Size the framing and the mist to the model on show. */
  private measure(): void {
    let height = FALLBACK_HEIGHT;
    try {
      // Measured at whatever size it's shown at: back to 100%.
      const shownAt = this.stage?.scale.x || 1;
      const measured = (this.stage?.getDimensions().y ?? 0) / shownAt;
      if (measured && Number.isFinite(measured) && measured > 0.3) height = Math.min(measured, 6);
    } catch {
      // Not measurable (no model yet): keep the fallback.
    }
    this.height = height;
    // The mist fits the model at 100%: it doesn't follow the chosen size.
    this.mist?.fit(height);
  }

  /** Warm the browser cache with the neighbours of `id` in the strip. */
  private prefetchAround(id: string): void {
    const order = pickerOrder(avatarStore.state);
    const index = order.findIndex((a) => a.id === id);
    if (index < 0) return;
    for (const delta of [1, -1]) {
      const entry = order[(index + delta + order.length) % order.length];
      const url = entry?.urlCompressed ?? entry?.url;
      if (!url || this.prefetched.has(url)) continue;
      this.prefetched.add(url);
      // Low priority: it must not hold up the model being shown.
      void fetch(url, { priority: "low" } as RequestInit).catch(() => this.prefetched.delete(url));
    }
  }
}
