import type { AvatarCatalogEntry } from "./avatar-catalog";
import type { ScreenState } from "./screens";
import type { VoicePeer, VoiceSignal } from "./voice";

export const PLAYER_UPDATE_MESSAGE = "player:update";

export interface PlayerUpdateMessage {
  x: number;
  y: number;
  z: number;
  rotY: number;
  anim: string;
}

export function isPlayerUpdateMessage(
  value: unknown,
): value is PlayerUpdateMessage {
  return (
    value != null &&
    typeof value === "object" &&
    Number.isFinite((value as PlayerUpdateMessage).x) &&
    Number.isFinite((value as PlayerUpdateMessage).y) &&
    Number.isFinite((value as PlayerUpdateMessage).z) &&
    Number.isFinite((value as PlayerUpdateMessage).rotY) &&
    typeof (value as PlayerUpdateMessage).anim === "string"
  );
}

// ── Teleport effect ──────────────────────────────────────────────────────────

/**
 * Client → server: the player is beaming out (`out`) or has arrived (`in`).
 * Send `in` right after the position update for the destination, so the
 * server relays the accepted position.
 */
export const TELEPORT_FX_MESSAGE = "player:teleport";

export type TeleportPhase = "out" | "in";

export interface TeleportFxSend {
  phase: TeleportPhase;
}

export function isTeleportFxSend(value: unknown): value is TeleportFxSend {
  if (value == null || typeof value !== "object") return false;
  const phase = (value as TeleportFxSend).phase;
  return phase === "out" || phase === "in";
}

/** Server → other clients: play the teleport effect on `sessionId`'s avatar. */
export interface TeleportFxMessage {
  sessionId: string;
  phase: TeleportPhase;
  /** Where the player arrived (`in` only): their last accepted position. */
  position?: { x: number; y: number; z: number };
  /** Server time of that position (`in` only), as in `PlayerState.updatedAt`. */
  updatedAt?: number;
}

// ── Token gates ──────────────────────────────────────────────────────────────

/** Server → client: which gates this player may enter. */
export const GATE_ACCESS_MESSAGE = "gate:access";

export interface GateAccessMessage {
  access: Record<string, boolean>;
}

/** Server → client: a position inside a gate was refused; go to `exit`. */
export const GATE_DENIED_MESSAGE = "gate:denied";

export interface GateDeniedMessage {
  gateId: string;
  exit: { x: number; y: number; z: number };
  label: string;
  requirement: string;
}

/** Client → server: the player's sign-in changed; re-check gate access. */
export const AUTH_UPDATE_MESSAGE = "auth:update";

export interface AuthUpdateMessage {
  accessToken: string | null;
}

export function isAuthUpdateMessage(value: unknown): value is AuthUpdateMessage {
  if (value == null || typeof value !== "object") return false;
  const token = (value as AuthUpdateMessage).accessToken;
  return token === null || typeof token === "string";
}

// ── Roles & permissions ──────────────────────────────────────────────────────

/** Server → client: what this player may do, resolved from their roles. */
export const ACCESS_SELF_MESSAGE = "access:self";

export interface AccessSelfMessage {
  isOwner: boolean;
  permissions: string[];
  /** Held roles, highest first, ending with `everyone`. */
  roleIds: string[];
  /** Rank of the highest held role; see `PlayerState.rolePosition`. */
  rolePosition: number;
  /** Restricted chunks only, by key. A chunk missing here is open to all. */
  chunks: Record<string, boolean>;
  /** Set while an admin previews the world as one role; null otherwise. */
  preview: RolePreview | null;
  /** Every role but `everyone`, highest first, for the Players list's Manage menu. */
  roles: RoleOption[];
}

export interface RoleOption {
  id: string;
  name: string;
  color: string;
  position: number;
  /** This player may give or take it: Manage Members and a role below their own. */
  assignable: boolean;
}

/** The role an admin is previewing the world as. */
export interface RolePreview {
  roleId: string;
  name: string;
  color: string;
}

/** Server → client: a position inside a members-only chunk was refused. */
export const CHUNK_DENIED_MESSAGE = "chunk:denied";

export interface ChunkDeniedMessage {
  chunkKey: string;
  title: string;
  /** Names of the roles that may enter. */
  roles: string[];
  /** Last accepted position, if any. */
  exit: { x: number; y: number; z: number } | null;
}

/** Client → server: a moderator kicks or bans another player. */
export const MOD_KICK_MESSAGE = "mod:kick";
export const MOD_BAN_MESSAGE = "mod:ban";

export interface ModActionMessage {
  sessionId: string;
}

export function isModActionMessage(value: unknown): value is ModActionMessage {
  return value != null && typeof value === "object" && typeof (value as ModActionMessage).sessionId === "string";
}

/** Client → server: give (`on`) or take a role from another player. Needs Manage Members. */
export const MOD_ROLE_MESSAGE = "mod:role";

export interface ModRoleMessage {
  sessionId: string;
  roleId: string;
  on: boolean;
}

export function isModRoleMessage(value: unknown): value is ModRoleMessage {
  if (!isModActionMessage(value)) return false;
  const { roleId, on } = value as ModRoleMessage;
  return typeof roleId === "string" && roleId.length > 0 && roleId.length <= 64 && typeof on === "boolean";
}

/** Server → client: why a kick or ban was refused. */
export const MOD_RESULT_MESSAGE = "mod:result";

export interface ModResultMessage {
  ok: boolean;
  error?: string;
  /** Shown instead of "Done." when an action succeeds. */
  message?: string;
}

// ── Summon ───────────────────────────────────────────────────────────────────

/** Client → server: call everyone in my chunk to me. Needs Summon Players. No payload. */
export const SUMMON_REQUEST_MESSAGE = "summon:request";

/** Server → client: someone in your chunk is calling everyone to them. */
export const SUMMON_OFFER_MESSAGE = "summon:offer";

/** How long a summon can be accepted, in ms. */
export const SUMMON_TTL_MS = 30_000;
/** Shortest gap between two summons by the same player, in ms. */
export const SUMMON_COOLDOWN_MS = 15_000;

export interface SummonOfferMessage {
  /** Unique per room, so a newer summon replaces an older one. */
  id: number;
  /** The summoner's name ("" for a guest). */
  from: string;
  /** Where the summoner stood when they sent it. */
  position: { x: number; y: number; z: number };
}

// ── Video screens ────────────────────────────────────────────────────────────

/**
 * Server → client: screen playback, by screen id. All screens on join, then
 * only the ones that changed. `serverNow` lets the client convert `at` to its
 * own clock.
 */
export const SCREEN_STATE_MESSAGE = "screen:state";

export interface ScreenStateMessage {
  screens: Record<string, ScreenState>;
  serverNow: number;
}

/**
 * Client → server: control a screen. Needs Control Screens, or access to the
 * screen's control gate (its apartment). See `parseScreenControl`.
 */
export const SCREEN_CONTROL_MESSAGE = "screen:control";

/** Client → server: the length of the video a screen loaded. Anyone may report it. */
export const SCREEN_DURATION_MESSAGE = "screen:duration";

export interface ScreenDurationMessage {
  screenId: string;
  index: number;
  /** Ad index, or -1 for the video itself. */
  ad: number;
  duration: number;
}

export function isScreenDurationMessage(value: unknown): value is ScreenDurationMessage {
  if (value == null || typeof value !== "object") return false;
  const v = value as ScreenDurationMessage;
  return typeof v.screenId === "string" && Number.isInteger(v.index) && Number.isInteger(v.ad) && Number.isFinite(v.duration);
}

/** Server → client: why a screen control was refused. */
export const SCREEN_REFUSED_MESSAGE = "screen:refused";

export interface ScreenRefusedMessage {
  screenId: string;
  error: string;
}

// ── Voice chat ───────────────────────────────────────────────────────────────

/** Server → client on join: how to reach other players. */
export const VOICE_CONFIG_MESSAGE = "voice:config";

export interface VoiceConfigMessage {
  iceServers: { urls: string | string[]; username?: string; credential?: string }[];
}

/** Client → server: the player joined or left voice chat. */
export const VOICE_JOIN_MESSAGE = "voice:join";

export interface VoiceJoinMessage {
  on: boolean;
}

export function isVoiceJoinMessage(value: unknown): value is VoiceJoinMessage {
  return value != null && typeof value === "object" && typeof (value as VoiceJoinMessage).on === "boolean";
}

/** Client → server: a player with Broadcast Voice goes live to their chunk, or stops. */
export const VOICE_BROADCAST_MESSAGE = "voice:broadcast";

export interface VoiceBroadcastMessage {
  on: boolean;
}

export function isVoiceBroadcastMessage(value: unknown): value is VoiceBroadcastMessage {
  return value != null && typeof value === "object" && typeof (value as VoiceBroadcastMessage).on === "boolean";
}

/** Server → client: the full list of players this client should be connected to. */
export const VOICE_PEERS_MESSAGE = "voice:peers";

export interface VoicePeersMessage {
  peers: VoicePeer[];
}

/**
 * WebRTC handshake, relayed by the server between connected pairs only.
 * Client → server: `{ to, signal }`. Server → client: `{ from, signal }`.
 */
export const VOICE_SIGNAL_MESSAGE = "voice:signal";

export interface VoiceSignalOut {
  to: string;
  signal: VoiceSignal;
}

export interface VoiceSignalIn {
  from: string;
  signal: VoiceSignal;
}

/** Client → server: a moderator mutes or unmutes a player in voice. Replies with `mod:result`. */
export const MOD_MUTE_MESSAGE = "mod:mute";

export interface ModMuteMessage {
  sessionId: string;
  muted: boolean;
}

export function isModMuteMessage(value: unknown): value is ModMuteMessage {
  return isModActionMessage(value) && typeof (value as ModMuteMessage).muted === "boolean";
}

// ── Text chat ────────────────────────────────────────────────────────────────

/** Longest chat message, in characters. Longer text is cut. */
export const CHAT_MAX_LENGTH = 300;

/** Client → server: say something in `world` or the room the player is in. */
export const CHAT_SEND_MESSAGE = "chat:send";

export interface ChatSendMessage {
  channel: string;
  text: string;
}

export function isChatSendMessage(value: unknown): value is ChatSendMessage {
  if (value == null || typeof value !== "object") return false;
  const { channel, text } = value as ChatSendMessage;
  return typeof channel === "string" && channel.length <= 200 && typeof text === "string" && text.length <= 2000;
}

/** Server → client: a message, sent only to players in its channel. Never stored. */
export const CHAT_MESSAGE = "chat:message";

export interface ChatMessage {
  id: number;
  channel: string;
  sessionId: string;
  /** From the sender's profile, as the server knows it. */
  name: string;
  avatar: string;
  roleColor: string;
  text: string;
  at: number;
}

/** Server → client: why a message wasn't sent. */
export const CHAT_REFUSED_MESSAGE = "chat:refused";

export interface ChatRefusedMessage {
  error: string;
}

/** Server → client: the room this player is standing in now, or null for none. */
export const CHAT_ROOM_MESSAGE = "chat:room";

export interface ChatRoomMessage {
  room: { channel: string; label: string } | null;
}

/** Control characters and invisible direction/zero-width marks. */
// eslint-disable-next-line no-control-regex
const CHAT_STRIP = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

/** Chat text as it is sent: control characters removed, trimmed, cut to length. */
export function cleanChatText(raw: string): string {
  return raw.replace(CHAT_STRIP, "").trim().slice(0, CHAT_MAX_LENGTH).trim();
}

// ── Avatars ──────────────────────────────────────────────────────────────────

/**
 * Server → client: every avatar in the catalog and which ones this player may
 * wear. Sent on join and whenever their access or the catalog changes.
 */
export const AVATAR_CATALOG_MESSAGE = "avatar:catalog";

export interface AvatarCatalogMessage {
  avatars: AvatarCatalogEntry[];
  /** avatarId → may wear. */
  unlocked: Record<string, boolean>;
}

/** Client → server: wear this avatar. Previewing in the picker never sends this. */
export const AVATAR_SELECT_MESSAGE = "avatar:select";

export interface AvatarSelectMessage {
  avatarId: string;
  /** Size to wear it at; the server clamps it. Missing keeps the current size. */
  scale?: number;
}

export function isAvatarSelectMessage(value: unknown): value is AvatarSelectMessage {
  if (value == null || typeof value !== "object") return false;
  const { avatarId: id, scale } = value as AvatarSelectMessage;
  if (scale !== undefined && (typeof scale !== "number" || !Number.isFinite(scale))) return false;
  return typeof id === "string" && id.length > 0 && id.length <= 64;
}

/** Server → client: the avatar asked for wasn't applied. */
export const AVATAR_REFUSED_MESSAGE = "avatar:refused";

export interface AvatarRefusedMessage {
  avatarId: string;
  error: string;
}

/** Shortest gap between accepted avatar changes from one player. */
export const AVATAR_CHANGE_MIN_INTERVAL_MS = 1000;

/**
 * Close codes for players removed by moderation. Kept clear of Colyseus's own
 * codes (4000–4010: 4001 server shutdown, 4003 failed to reconnect…), which
 * used to collide and showed a dropped connection as a ban.
 */
export const KICKED_CLOSE_CODE = 4101;
export const BANNED_CLOSE_CODE = 4103;

/** How long a dropped player keeps their place while the client reconnects, in seconds. */
export const RECONNECT_WINDOW_S = 30;

/** `rolePosition` of the owner, who outranks every role. */
export const OWNER_ROLE_POSITION = 1_000_000;
