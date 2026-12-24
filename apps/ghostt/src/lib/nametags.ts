import { Camera, RenderLayers, type Space } from "@oncyberio/engine";
import { CanvasTexture, LinearFilter, SRGBColorSpace, Sprite, SpriteMaterial, Vector3 } from "three";
import { avatarHeight, roundRect } from "@/lib/chat-bubbles";
import { voiceStore } from "@/lib/voice-store";

/** Space between the top of the avatar's head and the bottom of the tag, in metres. */
const HEAD_GAP = 0.12;
/** World height of a tag, in metres. Its width follows the name. */
const TAG_HEIGHT = 0.24;
/** Space between a tag and a chat bubble above it, in metres. */
const BUBBLE_GAP = 0.06;
/** Tags start fading out here and are gone at VISIBLE_RANGE, in metres from the camera. */
const FADE_START = 20;
const VISIBLE_RANGE = 26;
const MAX_NAME_CHARS = 20;

const SPEAKING_COLOR = "#4ade80";

// Canvas layout, in pixels.
const CANVAS_H = 88;
const PAD = 10;
const PIC = CANVAS_H - PAD * 2;
const RING = 4;
const FONT_PX = 36;
const NAME_GAP = 14;
const PAD_RIGHT = 28;

const _avatarPos = new Vector3();
const _camPos = new Vector3();

/** What a tag shows; a change of any part redraws it. */
interface Look {
  name: string;
  avatar: string;
  roleColor: string;
  speaking: boolean;
}

interface Tag {
  sprite: Sprite;
  texture: CanvasTexture | null;
  key: string;
  shown: boolean;
}

/** The bits of a player's synced state a tag needs. */
export interface NametagPlayer {
  name?: string;
  avatar?: string;
  roleColor?: string;
}

/** Profile pictures by URL: the image, or null once it failed (missing, or no CORS for a foreign host). */
const pictures = new Map<string, HTMLImageElement | null>();
const loading = new Set<string>();

function picture(url: string): HTMLImageElement | null | undefined {
  if (pictures.has(url)) return pictures.get(url);
  if (!loading.has(url)) {
    loading.add(url);
    const img = new Image();
    // Without CORS a foreign picture taints the canvas and WebGL refuses it.
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      loading.delete(url);
      pictures.set(url, img);
    };
    img.onerror = () => {
      loading.delete(url);
      pictures.set(url, null);
    };
    img.src = url;
  }
  return undefined;
}

function displayName(name: string, sessionId: string): string {
  const n = name.trim() || `Guest ${sessionId.slice(0, 4)}`;
  return n.length > MAX_NAME_CHARS ? `${n.slice(0, MAX_NAME_CHARS - 1)}…` : n;
}

function drawTag(look: Look, sessionId: string, img: HTMLImageElement | null): HTMLCanvasElement {
  const name = displayName(look.name, sessionId);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `600 ${FONT_PX}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.font = font;
  const textW = ctx.measureText(name).width;
  canvas.width = Math.ceil(PAD + PIC + NAME_GAP + textW + PAD_RIGHT);
  canvas.height = CANVAS_H;

  // Pill.
  ctx.fillStyle = "rgba(14, 14, 14, 0.72)";
  roundRect(ctx, 0, 0, canvas.width, CANVAS_H, CANVAS_H / 2);
  ctx.fill();

  // Picture, or the name's initial on the role colour.
  const cx = PAD + PIC / 2;
  const cy = CANVAS_H / 2;
  const r = PIC / 2 - RING;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    // Cover-fit a non-square picture.
    const s = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
    const w = img.naturalWidth * s;
    const h = img.naturalHeight * s;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = look.roleColor ? `${look.roleColor}88` : "rgba(255, 255, 255, 0.14)";
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = "#ffffff";
    ctx.font = `600 ${Math.round(r)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name[0].toUpperCase(), cx, cy + 1);
  }
  ctx.restore();

  // Ring: green while talking, else the role colour if there is one.
  const ring = look.speaking ? SPEAKING_COLOR : look.roleColor;
  if (ring) {
    ctx.strokeStyle = ring;
    ctx.lineWidth = RING;
    ctx.beginPath();
    ctx.arc(cx, cy, r + RING / 2, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.font = font;
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(name, PAD + PIC + NAME_GAP, cy + 1);
  return canvas;
}

/**
 * Name and profile picture over other players' heads. They face the camera,
 * follow the avatar, ring green while the player talks and fade with distance.
 */
export class Nametags {
  private tags = new Map<string, Tag>();

  constructor(private space: Space) {}

  /** How far a chat bubble over this player should rise to clear their tag, in metres. */
  bubbleLift = (sessionId: string): number => (this.tags.get(sessionId)?.shown ? TAG_HEIGHT + BUBBLE_GAP : 0);

  update(players: { forEach(cb: (p: NametagPlayer, sessionId: string) => void): void } | undefined, localId: string | undefined) {
    const seen = new Set<string>();
    const speaking = voiceStore.state.speaking;
    Camera.current?.getWorldPosition(_camPos);

    players?.forEach((p, sessionId) => {
      if (sessionId === localId) return;
      seen.add(sessionId);

      const look: Look = {
        name: p.name ?? "",
        avatar: p.avatar ?? "",
        roleColor: p.roleColor ?? "",
        speaking: !!speaking[sessionId],
      };
      const img = look.avatar ? picture(look.avatar) ?? null : null;
      const key = `${look.name}|${look.avatar}|${look.roleColor}|${look.speaking}|${img ? 1 : 0}`;

      let tag = this.tags.get(sessionId);
      if (!tag) {
        const material = new SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false });
        const sprite = new Sprite(material);
        sprite.center.set(0.5, 0); // anchored at its bottom edge
        sprite.renderOrder = 9; // under chat bubbles (10)
    sprite.layers.set(RenderLayers.OVERLAY); // drawn after post processing: crisp, not tone mapped
        sprite.visible = false;
        this.space.scene.add(sprite);
        tag = { sprite, texture: null, key: "", shown: false };
        this.tags.set(sessionId, tag);
      }
      if (tag.key !== key) {
        const canvas = drawTag(look, sessionId, img);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.minFilter = LinearFilter;
        texture.generateMipmaps = false;
        tag.texture?.dispose();
        tag.texture = texture;
        tag.sprite.material.map = texture;
        tag.sprite.material.needsUpdate = true;
        tag.sprite.scale.set((canvas.width / CANVAS_H) * TAG_HEIGHT, TAG_HEIGHT, 1);
        tag.key = key;
      }

      const avatar = this.space.components?.byId(`player-${sessionId}`) as any;
      if (!avatar?.getWorldPosition || avatar.visible === false) {
        tag.sprite.visible = tag.shown = false;
        return;
      }
      avatar.getWorldPosition(_avatarPos);
      const dist = _avatarPos.distanceTo(_camPos);
      tag.shown = dist <= VISIBLE_RANGE;
      tag.sprite.visible = tag.shown;
      if (!tag.shown) return;
      tag.sprite.position.set(_avatarPos.x, _avatarPos.y + avatarHeight(avatar) + HEAD_GAP, _avatarPos.z);
      tag.sprite.material.opacity = Math.min(1, (VISIBLE_RANGE - dist) / (VISIBLE_RANGE - FADE_START));
    });

    for (const id of [...this.tags.keys()]) if (!seen.has(id)) this.remove(id);
  }

  private remove(sessionId: string) {
    const tag = this.tags.get(sessionId);
    if (!tag) return;
    tag.sprite.removeFromParent();
    tag.sprite.material.dispose();
    tag.texture?.dispose();
    this.tags.delete(sessionId);
  }

  dispose() {
    for (const id of [...this.tags.keys()]) this.remove(id);
  }
}
