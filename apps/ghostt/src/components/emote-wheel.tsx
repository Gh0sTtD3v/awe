"use client";

import { useEffect, useState } from "react";
import { useStore } from "@/hooks/use-store";
import { getScript } from "../lib/game-script";
import { infoStore, setEmoteWheelOpen } from "../lib/info-store";
import { gameStore } from "../lib/game-store";
import { useTouchScreen } from "@/hooks/use-touch-screen";
import { EMOTES } from "../../shared/emotes";

const TOGGLE_KEY = "KeyQ";
const RADIUS = 150;

/** Speed choices under the wheel, after the moves' numbers (7, 8). */
const SPEEDS = [
  { fast: false, label: "Normal", icon: "🚶", key: EMOTES.length + 1 },
  { fast: true, label: "Fast", icon: "🏃", key: EMOTES.length + 2 },
];

function isTyping() {
  const el = document.activeElement;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
}

function releasePointer() {
  try {
    document.exitPointerLock();
  } catch {
    // ignore
  }
}

function open(next: boolean) {
  setEmoteWheelOpen(next);
  // The mouse has to be free to click a move.
  if (next) releasePointer();
}

function pick(id: string) {
  getScript()?.playEmote(id);
  setEmoteWheelOpen(false);
}

/** The wheel stays open, so the switch shows the new choice. */
function pickSpeed(fast: boolean) {
  getScript()?.setSpeed(fast);
}

/**
 * Q: a wheel of moves (sit on the floor, dances, yoga, wave, Kamehameha) and
 * the Normal / Fast speed switch. Click, or press the number; Q or Esc
 * closes. The round button next to the info button opens it too: it shows
 * its Q key and the current speed.
 */
export function EmoteWheel() {
  const { emoteWheelOpen } = useStore(infoStore);
  const { fast } = useStore(gameStore);
  const isTouch = useTouchScreen();
  const [hover, setHover] = useState<string | null>(null);
  const [buttonHover, setButtonHover] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping()) return;
      const isOpen = infoStore.state.emoteWheelOpen;
      if (e.code === TOGGLE_KEY) return open(!isOpen);
      if (!isOpen) return;
      if (e.code === "Escape") return open(false);
      const n = /^(Digit|Numpad)([1-9])$/.exec(e.code);
      const num = n ? Number(n[2]) : 0;
      const emote = EMOTES[num - 1];
      const speed = SPEEDS.find((sp) => sp.key === num);
      if (emote || speed) e.preventDefault();
      if (emote) pick(emote.id);
      else if (speed) pickSpeed(speed.fast);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        aria-label="Moves and speed (Q)"
        onClick={() => open(!infoStore.state.emoteWheelOpen)}
        onMouseEnter={() => setButtonHover(true)}
        onMouseLeave={() => setButtonHover(false)}
        className="fixed bottom-3 left-[calc(50%+48px)] z-50 flex h-16 w-16 items-center justify-center rounded-full text-[30px] shadow-lg"
        style={{
          background:
            "linear-gradient(25deg, rgb(0 0 0 / 92%), rgb(45 45 45 / 75%), rgb(89 89 89 / 95%), rgb(28 28 28))",
        }}
      >
        <span aria-hidden>🕺</span>
        {/* Always visible: the key that opens the wheel... */}
        {!isTouch && (
          <kbd className="pointer-events-none absolute -left-1 -top-1 flex h-6 w-6 items-center justify-center rounded-md border border-white/40 bg-black/90 font-mono text-[13px] font-bold text-white shadow">
            Q
          </kbd>
        )}
        {/* ...and the current speed. */}
        <span
          title={fast ? "Fast speed" : "Normal speed"}
          className={`pointer-events-none absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border text-[13px] shadow ${
            fast
              ? "border-cyan-300/80 bg-cyan-950/90"
              : "border-white/30 bg-black/90"
          }`}
        >
          {fast ? "🏃" : "🚶"}
        </span>
        {buttonHover && !emoteWheelOpen && (
          <span className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-black/80 px-2 py-1 text-[13px] text-white">
            {isTouch ? "Moves & speed" : "Press Q · moves & speed"}
          </span>
        )}
      </button>

      {emoteWheelOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 pb-24"
          onClick={() => open(false)}
        >
          {/* The wheel, then the speed switch under it; kept clear of the buttons at the bottom. */}
          <div
            className="flex flex-col items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="relative"
              style={{ width: RADIUS * 2 + 140, height: RADIUS * 2 + 120 }}
            >
              {/* Centre: what the hovered move is, or how to use the wheel. */}
              <div className="absolute left-1/2 top-1/2 flex h-36 w-36 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full bg-black/75 text-center text-white backdrop-blur-sm">
                <span className="px-3 text-[17px] font-semibold leading-tight">
                  {hover ? EMOTES.find((e) => e.id === hover)?.label : "Moves"}
                </span>
                <span className="mt-1 px-2 text-[12px] leading-tight text-white/60">
                  {hover
                    ? "Click"
                    : isTouch
                      ? "Tap a move"
                      : `Click or 1-${SPEEDS[SPEEDS.length - 1].key} · Q to close`}
                </span>
              </div>
              {EMOTES.map((emote, i) => {
                const angle = (i / EMOTES.length) * Math.PI * 2 - Math.PI / 2;
                const x = Math.cos(angle) * RADIUS;
                const y = Math.sin(angle) * RADIUS;
                return (
                  <button
                    key={emote.id}
                    onClick={() => pick(emote.id)}
                    onMouseEnter={() => setHover(emote.id)}
                    onMouseLeave={() => setHover(null)}
                    className="absolute flex h-[104px] w-[104px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-2 border-white/15 bg-black/70 text-white backdrop-blur-sm transition-transform hover:scale-110 hover:border-cyan-300/80 hover:bg-black/85"
                    style={{
                      left: `calc(50% + ${x}px)`,
                      top: `calc(50% + ${y}px)`,
                    }}
                  >
                    <span className="text-[34px] leading-none">
                      {emote.icon}
                    </span>
                    <span className="mt-1 px-1 text-center text-[12px] leading-tight">
                      {emote.label}
                    </span>
                    <kbd className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full border border-white/25 bg-black/90 font-mono text-[12px]">
                      {i + 1}
                    </kbd>
                  </button>
                );
              })}
            </div>
            {/* Speed: stays on until the other one is picked. */}
            <div className="flex items-center gap-1 rounded-full border-2 border-white/15 bg-black/75 p-1 text-white backdrop-blur-sm">
              <span className="px-3 text-[12px] uppercase tracking-wide text-white/60">
                Speed
              </span>
              {SPEEDS.map((sp) => {
                const on = sp.fast === fast;
                return (
                  <button
                    key={sp.label}
                    onClick={() => pickSpeed(sp.fast)}
                    aria-pressed={on}
                    className={`relative flex items-center gap-2 rounded-full px-4 py-2 text-[15px] transition-colors ${
                      on
                        ? "bg-cyan-400/25 text-white ring-2 ring-cyan-300/80"
                        : "text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <span className="text-[20px] leading-none">{sp.icon}</span>
                    {sp.label}
                    {!isTouch && (
                      <kbd className="ml-1 flex h-5 w-5 items-center justify-center rounded-full border border-white/25 bg-black/90 font-mono text-[11px]">
                        {sp.key}
                      </kbd>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
