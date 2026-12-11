import { describe, expect, it } from "vitest";
import { EMOTES, emoteById } from "../shared/emotes";

describe("emote wheel list", () => {
  it("has the six moves in wheel order, with unique ids", () => {
    expect(EMOTES.map((e) => e.id)).toEqual(["sit", "dance1", "dance2", "yoga", "wave", "kamehameha"]);
    expect(new Set(EMOTES.map((e) => e.id)).size).toBe(EMOTES.length);
  });

  it("only one-shot moves have a duration", () => {
    expect(emoteById("wave")?.duration).toBeGreaterThan(0);
    expect(emoteById("kamehameha")?.duration).toBeGreaterThan(0);
    expect(emoteById("sit")?.duration).toBeUndefined();
    expect(emoteById("nope")).toBeNull();
  });
});
