import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AVATAR,
  DEFAULT_AVATAR_ID,
  avatarOrDefault,
  clampAvatarScale,
  describeAvatarAccess,
  mayWearAvatar,
  parseAvatarCatalog,
  unlockMethods,
} from "../shared/avatar-catalog";

const pepe = { id: "pepe", name: "Roller Pepe", url: "https://example.com/pepe.glb", image: "/assets/pepe.png" };
const vip = { id: "vip-cat", name: "VIP Cat", url: "https://example.com/cat.glb", access: { roleIds: ["vip"] } };
const roids = {
  id: "roid",
  name: "Roid",
  url: "https://example.com/roid.glb",
  access: { requirement: { requirementType: "cft20", ticker: "roids", minAmount: "100" } },
};

describe("parseAvatarCatalog", () => {
  it("falls back to just the default avatar for a missing or broken file", () => {
    expect(parseAvatarCatalog(null)).toEqual([DEFAULT_AVATAR]);
    expect(parseAvatarCatalog({ not: "an array" })).toEqual([DEFAULT_AVATAR]);
  });

  it("puts the default first, never restricted, and keeps the rest in file order", () => {
    const catalog = parseAvatarCatalog([
      pepe,
      { id: DEFAULT_AVATAR_ID, name: "Sunny", url: "https://example.com/sun.glb", access: { roleIds: ["vip"] } },
      vip,
    ]);
    expect(catalog.map((a) => a.id)).toEqual([DEFAULT_AVATAR_ID, "pepe", "vip-cat"]);
    expect(catalog[0]).toMatchObject({ name: "Sunny", url: "https://example.com/sun.glb", access: null });
  });

  it("drops malformed entries, repeated ids and unsafe links", () => {
    const catalog = parseAvatarCatalog([
      pepe,
      { ...pepe, name: "Second Pepe" },
      { id: "no-url", name: "Nothing" },
      { id: "bad id!", url: "https://example.com/x.glb" },
      { id: "js", url: "javascript:alert(1)" },
      { id: "pic", url: "https://example.com/p.glb", image: "data:image/png;base64,AAAA" },
    ]);
    expect(catalog.map((a) => a.id)).toEqual([DEFAULT_AVATAR_ID, "pepe", "pic"]);
    expect(catalog.find((a) => a.id === "pepe")?.name).toBe("Roller Pepe");
    expect(catalog.find((a) => a.id === "pic")?.image).toBeNull();
  });

  it("reads roles, token requirements and the reserved shop price", () => {
    const catalog = parseAvatarCatalog([vip, roids, { ...pepe, id: "shop", shop: { price: 10, currency: "ATOM" } }]);
    expect(catalog.find((a) => a.id === "vip-cat")?.access).toEqual({ roleIds: ["vip"], requirement: null });
    expect(catalog.find((a) => a.id === "roid")?.access).toEqual({
      roleIds: [],
      requirement: { type: "cft20", chain: "cosmos", ticker: "ROIDS", minAmount: "100" },
    });
    expect(catalog.find((a) => a.id === "shop")?.shop).toEqual({ price: "10", currency: "ATOM" });
  });

  it("treats an access block with no usable rule as administrators only, not everyone", () => {
    const [, entry] = parseAvatarCatalog([{ ...pepe, access: { requirement: { requirementType: "cft20" } } }]);
    expect(entry.access).toEqual({ roleIds: [], requirement: null });
    expect(describeAvatarAccess(entry)).toBe("Administrators only");
  });
});

describe("avatar access", () => {
  const catalog = parseAvatarCatalog([pepe, vip, roids]);
  const [, open, vipCat, roid] = catalog;
  const guest = { administrator: false, roleIds: ["everyone"] };

  it("lets everyone wear open avatars without asking about tokens", async () => {
    const meets = vi.fn(async () => false);
    expect(await mayWearAvatar(open, guest, meets)).toBe(true);
    expect(meets).not.toHaveBeenCalled();
  });

  it("unlocks by role, by holding the token, or as an administrator", async () => {
    const no = async () => false;
    const yes = async () => true;
    expect(await mayWearAvatar(vipCat, guest, no)).toBe(false);
    expect(await mayWearAvatar(vipCat, { administrator: false, roleIds: ["everyone", "vip"] }, no)).toBe(true);
    expect(await mayWearAvatar(roid, guest, no)).toBe(false);
    expect(await mayWearAvatar(roid, guest, yes)).toBe(true);
    expect(await mayWearAvatar(roid, { administrator: true, roleIds: [] }, no)).toBe(true);
  });

  it("says how to unlock in words", () => {
    expect(describeAvatarAccess(open)).toBe("");
    expect(describeAvatarAccess(vipCat, (id) => id.toUpperCase())).toBe("VIP");
    expect(describeAvatarAccess(roid)).toBe("≥ 100 ROIDS");
  });

  it("keeps an avatar for sale locked until it's owned", async () => {
    const [, forSale, mixed] = parseAvatarCatalog([
      { ...pepe, id: "sale", shop: { price: "10", currency: "ATOM" } },
      { ...vip, id: "mixed", shop: { price: "5", currency: "ATOM" } },
    ]);
    const no = async () => false;
    expect(await mayWearAvatar(forSale, guest, no)).toBe(false);
    expect(await mayWearAvatar(forSale, guest, no, (id) => id === "sale")).toBe(true);
    expect(await mayWearAvatar(forSale, { administrator: true, roleIds: [] }, no)).toBe(true);
    // Either way in: the role, or buying it.
    expect(await mayWearAvatar(mixed, { administrator: false, roleIds: ["vip"] }, no)).toBe(true);
    expect(describeAvatarAccess(mixed, (id) => id.toUpperCase())).toBe("VIP or buy for 5 ATOM");
    expect(unlockMethods(mixed)).toEqual({ role: true, token: false, purchase: true });
  });

  it("shows the default for unknown ids", () => {
    expect(avatarOrDefault(catalog, "nope").id).toBe(DEFAULT_AVATAR_ID);
    expect(avatarOrDefault(catalog, null).id).toBe(DEFAULT_AVATAR_ID);
    expect(avatarOrDefault(catalog, "pepe").id).toBe("pepe");
  });
});

describe("clampAvatarScale", () => {
  it("snaps sizes to 5% steps within 75–125%, and treats junk as 100%", () => {
    expect(clampAvatarScale(1)).toBe(1);
    expect(clampAvatarScale(1.12)).toBe(1.1);
    expect(clampAvatarScale(0.83)).toBe(0.85);
    expect(clampAvatarScale(0.2)).toBe(0.75);
    expect(clampAvatarScale(3)).toBe(1.25);
    expect(clampAvatarScale(Number.NaN)).toBe(1);
    expect(clampAvatarScale("big")).toBe(1);
    // A float32 round trip lands back on the step.
    expect(clampAvatarScale(Math.fround(1.1))).toBe(1.1);
  });
});
