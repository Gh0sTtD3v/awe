import { MapSchema, Schema, type } from "@colyseus/schema";
import { DEFAULT_AVATAR_ID } from "./avatar-catalog";

export class PlayerState extends Schema {
  @type("string") sessionId: string = "";
  /** Username from the player's profile. Empty when signed out or not set. */
  @type("string") name: string = "";
  /** Profile picture URL. Empty when there's none. */
  @type("string") avatar: string = "";
  /** Avatar catalog id of the 3D model worn (see shared/avatar-catalog.ts). */
  @type("string") vrm: string = DEFAULT_AVATAR_ID;
  /** Size of the avatar the player chose (see clampAvatarScale). */
  @type("float32") avatarScale: number = 1;
  @type("float32") x: number = 0;
  @type("float32") y: number = 0;
  @type("float32") z: number = 0;
  @type("float32") rotY: number = 0;
  @type("string") anim: string = "idle";
  @type("float64") updatedAt: number = 0;
  /** The player's highest role, for the Players list. Empty name = only `everyone`. */
  @type("string") roleId: string = "everyone";
  @type("string") roleName: string = "";
  @type("string") roleColor: string = "";
  /** Rank used for moderation: higher outranks lower; the owner is highest. */
  @type("float64") rolePosition: number = 0;
  /** Every held role id but `everyone`, comma-separated, for in-world role assignment. */
  @type("string") roleIds: string = "";
  /** Signed in with a real account, so roles can be given to them. */
  @type("boolean") hasAccount: boolean = false;
  /** A guest's roles were given for this visit only; they end when the guest leaves. */
  @type("boolean") tempRoles: boolean = false;
  /** In voice chat. */
  @type("boolean") inVoice: boolean = false;
  /** Silenced in voice by a moderator (for this session). */
  @type("boolean") voiceMuted: boolean = false;
  /** Live: heard at full volume by everyone outside rooms in the same chunk. */
  @type("boolean") broadcasting: boolean = false;
}

export class GameState extends Schema {
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
}
