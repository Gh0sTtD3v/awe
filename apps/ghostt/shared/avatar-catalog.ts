import { describeRequirement, requirementOf, type GateRequirement } from "./gates";

/**
 * The avatars players may wear, read from `avatar-catalog.json` in the data
 * folder by the game server and sent to each client. Isomorphic.
 *
 * File format, a JSON array:
 *
 *   [{
 *     "id": "pepe",                      // unique, [a-z0-9_-], ≤ 64 chars
 *     "name": "Roller Pepe",
 *     "url": "https://…/pepe.glb",       // VRM / GLB
 *     "urlCompressed": "https://…/x.vrm", // optional KTX build: loads faster
 *     "image": "https://…/pepe.png",     // optional picture for the picker
 *     "access": {                        // optional; absent = everyone
 *       "roleIds": ["vip"],              // any of these roles…
 *       "requirement": {                 // …or holding this (same fields as a token gate)
 *         "requirementType": "cft20", "ticker": "ROIDS", "minAmount": "100"
 *       }
 *     },
 *     "shop": { "price": "10", "currency": "ATOM" } // or buy it (the shop isn't open yet)
 *   }]
 *
 * An avatar with neither `access` nor `shop` is open to everyone. Otherwise a
 * player may wear it with a listed role, the token, or by owning it
 * (purchase); administrators may wear everything. The default avatar is
 * always present and open to everyone.
 */

export const DEFAULT_AVATAR_ID = "sunshine";

export interface AvatarAccess {
  /** Holding any of these roles unlocks the avatar. */
  roleIds: string[];
  /** Meeting this unlocks it too. */
  requirement: GateRequirement | null;
}

export interface AvatarShop {
  price: string;
  currency: string;
}

export interface AvatarEntry {
  id: string;
  name: string;
  url: string;
  urlCompressed: string | null;
  image: string | null;
  /** Null: no role or token unlocks it (open to everyone unless it's for sale). */
  access: AvatarAccess | null;
  /** For sale: owning it unlocks it. */
  shop: AvatarShop | null;
}

/** How an avatar can be unlocked, in words: one chip per way in. */
export interface AvatarUnlockLabels {
  /** Role names: "VIP". */
  roles: string[];
  /** "≥ 100 ROIDS". */
  token: string | null;
  /** "10 ATOM". */
  price: string | null;
}

/** As sent to clients: with readable lines on how to unlock it. */
export interface AvatarCatalogEntry extends AvatarEntry {
  /** "VIP or ≥ 100 ROIDS"; empty when open to everyone. */
  accessLabel: string;
  unlock: AvatarUnlockLabels;
}

export const DEFAULT_AVATAR: AvatarEntry = {
  id: DEFAULT_AVATAR_ID,
  name: "Summer",
  url: "https://cyber.mypinata.cloud/ipfs/QmQdEGgHE75rtiC3rppPnbmPauVG7qMiaB6wFdu9aobp9R?filename=sunshine.glb",
  urlCompressed:
    "https://cyber.mypinata.cloud/ipfs/QmPX6su2ExcPHiC1dKfpJk5aG94sZq7WogBd8Mp4LJ26Ck?filename=1684325990803.vrm",
  image: "https://cyber.mypinata.cloud/ipfs/QmdjrN7H1bxvc4pUZknYUQabg6MGP3M3cZskz91Gm9yCaZ?filename=summer_dck59g.png",
  access: null,
  shop: null,
};

const ID_PATTERN = /^[a-z0-9_-]{1,64}$/i;

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

/** http(s) or a site path; anything else (javascript:, data:) is dropped. */
function link(value: unknown): string | null {
  const url = text(value, 2048);
  if (!url) return null;
  return /^https?:\/\//i.test(url) || url.startsWith("/") ? url : null;
}

function accessOf(value: unknown): AvatarAccess | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { roleIds?: unknown; requirement?: unknown };
  const roleIds = Array.isArray(raw.roleIds)
    ? raw.roleIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64)
    : [];
  const requirement = raw.requirement && typeof raw.requirement === "object" ? requirementOf(raw.requirement) : null;
  // A restriction nobody can meet still locks: an `access` block with no usable
  // rule means "nobody but administrators", not "everyone".
  return { roleIds, requirement };
}

function shopOf(value: unknown): AvatarShop | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { price?: unknown; currency?: unknown };
  const price = text(String(raw.price ?? ""), 32);
  const currency = text(raw.currency, 16);
  return price && currency ? { price, currency } : null;
}

function entryOf(value: unknown): AvatarEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" && ID_PATTERN.test(raw.id) ? raw.id : null;
  const url = link(raw.url);
  if (!id || !url) return null;
  return {
    id,
    name: text(raw.name, 64) ?? id,
    url,
    urlCompressed: link(raw.urlCompressed),
    image: link(raw.image),
    access: raw.access == null ? null : accessOf(raw.access),
    shop: shopOf(raw.shop),
  };
}

/**
 * The catalog from parsed JSON. Malformed entries and repeated ids are
 * dropped. The default avatar always comes first and is never restricted.
 */
export function parseAvatarCatalog(json: unknown): AvatarEntry[] {
  const out: AvatarEntry[] = [];
  const seen = new Set<string>();
  for (const value of Array.isArray(json) ? json : []) {
    const entry = entryOf(value);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  const index = out.findIndex((e) => e.id === DEFAULT_AVATAR_ID);
  const fallback = index >= 0 ? { ...out.splice(index, 1)[0], access: null, shop: null } : DEFAULT_AVATAR;
  return [fallback, ...out];
}

export function findAvatar(catalog: readonly AvatarEntry[], id: string): AvatarEntry | null {
  return catalog.find((e) => e.id === id) ?? null;
}

/** The entry to show for `id`: unknown ids fall back to the default. */
export function avatarOrDefault(catalog: readonly AvatarEntry[], id: string | null | undefined): AvatarEntry {
  return (id ? findAvatar(catalog, id) : null) ?? findAvatar(catalog, DEFAULT_AVATAR_ID) ?? DEFAULT_AVATAR;
}

/** True when anyone may wear it: no role, token or price on it. */
export function isOpenAvatar(entry: AvatarEntry): boolean {
  return !entry.access && !entry.shop;
}

/** The ways an avatar can be unlocked, for lock badges. */
export function unlockMethods(entry: AvatarEntry): { role: boolean; token: boolean; purchase: boolean } {
  return {
    role: !!entry.access?.roleIds.length,
    token: !!entry.access?.requirement,
    purchase: !!entry.shop,
  };
}

/** Each way to unlock the avatar, in words. `roleName` turns role ids into names. */
export function avatarUnlockLabels(
  entry: AvatarEntry,
  roleName: (id: string) => string = (id) => id,
): AvatarUnlockLabels {
  return {
    roles: (entry.access?.roleIds ?? []).map(roleName),
    token: entry.access?.requirement ? describeRequirement(entry.access.requirement) : null,
    price: entry.shop ? `${entry.shop.price} ${entry.shop.currency}` : null,
  };
}

/** Who the avatar is for, in one line. `roleName` turns role ids into names. */
export function describeAvatarAccess(entry: AvatarEntry, roleName: (id: string) => string = (id) => id): string {
  if (isOpenAvatar(entry)) return "";
  const { roles, token, price } = avatarUnlockLabels(entry, roleName);
  const parts = [...roles, ...(token ? [token] : []), ...(price ? [`buy for ${price}`] : [])];
  return parts.length ? parts.join(" or ") : "Administrators only";
}

/**
 * May this player wear the avatar? `meetsRequirement` is asked only when a
 * role or purchase doesn't already decide it (it may hit a token indexer).
 * `owns` says whether they bought it; until the shop opens nobody has.
 */
export async function mayWearAvatar(
  entry: AvatarEntry,
  player: { administrator: boolean; roleIds: readonly string[] },
  meetsRequirement: (requirement: GateRequirement) => Promise<boolean>,
  owns: (avatarId: string) => boolean = () => false,
): Promise<boolean> {
  if (isOpenAvatar(entry) || player.administrator) return true;
  if (entry.access?.roleIds.some((id) => player.roleIds.includes(id))) return true;
  if (entry.shop && owns(entry.id)) return true;
  return entry.access?.requirement ? meetsRequirement(entry.access.requirement) : false;
}

/** Avatar size players may choose, as a scale of the model (1 = as made). */
export const AVATAR_SCALE_MIN = 0.75;
export const AVATAR_SCALE_MAX = 1.25;
export const AVATAR_SCALE_STEP = 0.05;

/** A size from a player: clamped to the allowed range and snapped to the step. Junk → 1. */
export function clampAvatarScale(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 1;
  const snapped = Math.round(n / AVATAR_SCALE_STEP) * AVATAR_SCALE_STEP;
  const clamped = Math.min(AVATAR_SCALE_MAX, Math.max(AVATAR_SCALE_MIN, snapped));
  return Math.round(clamped * 100) / 100;
}
