/**
 * Emotes: moves any player can do anywhere, from the Q wheel. The clips are
 * built into the engine (packages/engine/src/internal/avatar/vrm/emotes.js),
 * so other players see them through the usual animation updates.
 */

export interface EmoteDef {
  id: string;
  /** Avatar clip name. */
  clip: string;
  label: string;
  icon: string;
  /** Seconds for moves that play once and end by themselves; loops have none. */
  duration?: number;
}

export const EMOTES: EmoteDef[] = [
  { id: "sit", clip: "sittingFloor", label: "Sit on the floor", icon: "🧘" },
  { id: "dance1", clip: "dance1", label: "Dance 1", icon: "💃" },
  { id: "dance2", clip: "dance2", label: "Dance 2", icon: "🕺" },
  { id: "yoga", clip: "yoga", label: "Yoga", icon: "🌳" },
  { id: "wave", clip: "wave", label: "Wave", icon: "👋", duration: 2.8 },
  { id: "kamehameha", clip: "kamehameha", label: "Kamehameha", icon: "🔵", duration: 3.8 },
];

export function emoteById(id: string): EmoteDef | null {
  return EMOTES.find((e) => e.id === id) ?? null;
}

/** Kamehameha timing, in seconds from the start (matches the engine clip). */
export const KAMEHAMEHA = { chargeFrom: 0.4, fireAt: 1.8, fireUntil: 3.3 };
