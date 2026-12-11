import { describe, expect, it } from "vitest";
import { AnimationClip } from "three";
// @ts-ignore plain JS module
import { makeEmotes } from "../src/internal/avatar/vrm/emotes";

describe("built-in emotes", () => {
  const emotes = makeEmotes();

  it("builds the six moves", () => {
    expect(Object.keys(emotes).sort()).toEqual(["DANCE1", "DANCE2", "KAMEHAMEHA", "SITTINGFLOOR", "WAVE", "YOGA"]);
  });

  it("gives clips three.js can parse, with finite unit rotations", () => {
    for (const e of Object.values<any>(emotes)) {
      const clip = AnimationClip.parse(e.clip);
      expect(clip.duration).toBeGreaterThan(0);
      expect(clip.tracks.length).toBeGreaterThan(10);
      for (const t of clip.tracks) {
        expect(t.name.startsWith("mixamorig")).toBe(true);
        for (const v of t.values) expect(Number.isFinite(v)).toBe(true);
        if (t.name.endsWith(".quaternion")) {
          for (let i = 0; i < t.values.length; i += 4) {
            const n = Math.hypot(t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]);
            expect(n).toBeCloseTo(1, 5);
          }
        }
      }
    }
  });

  it("loops the poses and plays the wave and Kamehameha once", () => {
    expect(emotes.SITTINGFLOOR.emote.loop).toBe("repeat");
    expect(emotes.WAVE.emote.loop).toBe("once");
    expect(emotes.KAMEHAMEHA.emote.loop).toBe("once");
  });
});
