import {
  AdditiveBlending,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
  type Object3D,
} from "three";
import { KAMEHAMEHA } from "../../shared/emotes";

const BEAM_LENGTH = 14;

// Bone names: Mixamo rigs (the default avatars) and common VRM exports.
const LEFT_HAND = /(^|[^a-z])(left_?hand|hand_?l|l_hand)$/i;
const RIGHT_HAND = /(^|[^a-z])(right_?hand|hand_?r|r_hand)$/i;
const HIPS = /hips$/i;

/** A humanoid bone: from the VRM humanoid if the model has one, else by name. */
function findBone(model: any, humanoidName: string, byName: RegExp): Object3D | null {
  if (!model) return null;
  const cache = (model.__emoteBones ??= {});
  if (cache[humanoidName] !== undefined) return cache[humanoidName];
  const humanoid = model.vrm?.humanoid ?? model.humanoid;
  let found: Object3D | null =
    humanoid?.getRawBoneNode?.(humanoidName) ?? humanoid?.getNormalizedBoneNode?.(humanoidName) ?? null;
  if (!found) {
    model.traverse((o: any) => {
      if (!found && o.isBone && byName.test(o.name.replace(/^mixamorig[:_]?/i, "_"))) found = o;
    });
  }
  cache[humanoidName] = found;
  return found;
}

interface Fx {
  group: Group;
  ball: Mesh;
  beam: Mesh;
  startedAt: number;
}

/**
 * The glow and beam of the Kamehameha emote, for every avatar playing it
 * (local and remote): a ball growing between the hands while charging, then
 * a beam straight out of the hands, timed by the clip itself (every client
 * plays it, through the animation name).
 */
export class KamehamehaFx {
  private fx = new Map<string, Fx>();
  private ballGeo = new SphereGeometry(1, 20, 14);
  private beamGeo = new CylinderGeometry(1, 1, 1, 20, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  private glow = new MeshBasicMaterial({ color: 0x5fd4ff, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false });
  private core = new MeshBasicMaterial({ color: 0xe8fbff, transparent: true, opacity: 0.95, blending: AdditiveBlending, depthWrite: false });
  private _a = new Vector3();
  private _b = new Vector3();
  private _hips = new Vector3();

  constructor(private scene: Object3D) {}

  /** avatars: id -> avatar component, for every avatar in the room. */
  update(avatars: Map<string, any>): void {
    const now = performance.now() / 1000;
    for (const [id, avatar] of avatars) {
      const playing = String(avatar?.data?.animation ?? "").toLowerCase() === "kamehameha";
      let fx = this.fx.get(id);
      if (!playing) {
        if (fx) this.remove(id);
        continue;
      }
      if (!fx) fx = this.add(id, now);
      // The clip's own clock: right even when the move is restarted without
      // an idle in between (other players may never see that idle).
      const action = avatar?._avatar?.vrm?.vrm?.possibleActions?.KAMEHAMEHA;
      const t = typeof action?.time === "number" ? action.time : now - fx.startedAt;
      this.place(fx, avatar, t);
    }
    for (const id of [...this.fx.keys()]) if (!avatars.has(id)) this.remove(id);
  }

  private add(id: string, now: number): Fx {
    const group = new Group();
    const ball = new Mesh(this.ballGeo, this.glow);
    const ballCore = new Mesh(this.ballGeo, this.core);
    ballCore.scale.setScalar(0.55);
    ball.add(ballCore);
    const beam = new Mesh(this.beamGeo, this.glow);
    const beamCore = new Mesh(this.beamGeo, this.core);
    beamCore.scale.set(0.5, 0.5, 1);
    beam.add(beamCore);
    group.add(ball, beam);
    group.visible = false;
    this.scene.add(group);
    const fx = { group, ball, beam, startedAt: now };
    this.fx.set(id, fx);
    return fx;
  }

  private remove(id: string): void {
    const fx = this.fx.get(id);
    if (!fx) return;
    fx.group.removeFromParent();
    this.fx.delete(id);
  }

  private place(fx: Fx, avatar: any, t: number): void {
    const model = avatar?._avatar?.vrm?.vrm;
    const left = findBone(model, "leftHand", LEFT_HAND);
    const right = findBone(model, "rightHand", RIGHT_HAND);
    const hips = findBone(model, "hips", HIPS);
    if (!left || !right || !hips || t < KAMEHAMEHA.chargeFrom || t > KAMEHAMEHA.fireUntil + 0.2) {
      fx.group.visible = false;
      return;
    }
    left.getWorldPosition(this._a);
    right.getWorldPosition(this._b);
    const hands = this._a.add(this._b).multiplyScalar(0.5);
    hips.getWorldPosition(this._hips);
    fx.group.visible = true;
    fx.group.position.copy(hands);

    if (t < KAMEHAMEHA.fireAt) {
      // Charging: the ball grows and flickers.
      const k = Math.min(1, (t - KAMEHAMEHA.chargeFrom) / (KAMEHAMEHA.fireAt - KAMEHAMEHA.chargeFrom));
      fx.ball.visible = true;
      fx.ball.scale.setScalar(0.06 + 0.16 * k + 0.02 * Math.sin(t * 40));
      fx.beam.visible = false;
      return;
    }

    // Firing: the beam goes the way the hands point (away from the hips, level).
    const dir = this._b.copy(hands).sub(this._hips).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    fx.group.lookAt(this._hips.copy(hands).add(dir));
    const grow = Math.min(1, (t - KAMEHAMEHA.fireAt) / 0.2);
    const fade = t > KAMEHAMEHA.fireUntil ? Math.max(0, 1 - (t - KAMEHAMEHA.fireUntil) / 0.2) : 1;
    const r = (0.16 + 0.02 * Math.sin(t * 50)) * fade;
    fx.ball.visible = true;
    fx.ball.scale.setScalar(0.26 * fade);
    fx.beam.visible = fade > 0;
    fx.beam.scale.set(r, r, BEAM_LENGTH * grow);
  }

  dispose(): void {
    for (const id of [...this.fx.keys()]) this.remove(id);
    this.ballGeo.dispose();
    this.beamGeo.dispose();
    this.glow.dispose();
    this.core.dispose();
  }
}
