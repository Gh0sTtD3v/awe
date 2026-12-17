import { Store } from "@/hooks/use-store";
import { DEFAULT_AVATAR_ID, type AvatarCatalogEntry } from "../../shared/avatar-catalog";

/** Where the last avatar picked (with "Use") is remembered on this device. */
const REMEMBERED_KEY = "ghostt:avatar";

interface AvatarState {
  /** From the server; empty until the first catalog message. */
  catalog: AvatarCatalogEntry[];
  /** avatarId → may wear. */
  unlocked: Record<string, boolean>;
  /** The avatar the server says we wear. */
  currentId: string;
  /** No new avatar until this time (ms since epoch): the cooldown after a change. */
  cooldownUntil: number;
  picker: {
    open: boolean;
    /** Shown on the staging avatar; nothing is sent until "Use". */
    stagedId: string;
    /** The staged model is still downloading. */
    loading: boolean;
    /** A refusal from the server, shown in the picker. */
    error: string | null;
  };
}

export const avatarStore = new Store<AvatarState>({
  catalog: [],
  unlocked: {},
  currentId: DEFAULT_AVATAR_ID,
  cooldownUntil: 0,
  picker: { open: false, stagedId: DEFAULT_AVATAR_ID, loading: false, error: null },
});

export function setAvatarCatalog(catalog: AvatarCatalogEntry[], unlocked: Record<string, boolean>) {
  avatarStore.update({ catalog, unlocked });
}

export function setCurrentAvatar(currentId: string) {
  if (avatarStore.state.currentId !== currentId) avatarStore.update({ currentId });
}

/** How long the Equip button rests after equipping, so nobody spams avatar changes. */
export const EQUIP_COOLDOWN_MS = 5000;

/** Rest the Equip button for {@link EQUIP_COOLDOWN_MS}. */
export function startAvatarCooldown() {
  avatarStore.update({ cooldownUntil: Date.now() + EQUIP_COOLDOWN_MS });
}

/** Milliseconds until another avatar may be equipped (0 when ready). */
export function avatarCooldownLeft(): number {
  return Math.max(0, avatarStore.state.cooldownUntil - Date.now());
}

export function updatePicker(picker: Partial<AvatarState["picker"]>) {
  avatarStore.update({ picker: { ...avatarStore.state.picker, ...picker } });
}

/**
 * The catalog in picker order: unlocked first, catalog order within each
 * group (the default avatar leads).
 */
export function pickerOrder(state: Pick<AvatarState, "catalog" | "unlocked">): AvatarCatalogEntry[] {
  return [...state.catalog.filter((a) => state.unlocked[a.id]), ...state.catalog.filter((a) => !state.unlocked[a.id])];
}

export function rememberedAvatar(): string | null {
  try {
    return localStorage.getItem(REMEMBERED_KEY);
  } catch {
    return null;
  }
}

export function rememberAvatar(id: string) {
  try {
    localStorage.setItem(REMEMBERED_KEY, id);
  } catch {
    // Private mode or storage full: the pick just isn't remembered.
  }
}
