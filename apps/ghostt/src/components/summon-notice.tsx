"use client";

import { useEffect, useState } from "react";
import { useStore } from "@/hooks/use-store";
import { getScript } from "../lib/game-script";
import { infoStore, setSummonOffer } from "../lib/info-store";

const ACCEPT_KEY = "KeyY";
const IGNORE_KEY = "KeyN";

function answer(accept: boolean) {
  void getScript()?.answerSummon(accept);
}

/**
 * Someone in this chunk (a guide, a speaker) is calling everyone over:
 * Teleport (Y) or Ignore (N). Disappears by itself when the summon expires.
 */
export function SummonNotice() {
  const { summonOffer } = useStore(infoStore);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!summonOffer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.code === ACCEPT_KEY) answer(true);
      else if (e.code === IGNORE_KEY) answer(false);
    };
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t > summonOffer.expiresAt) setSummonOffer(null);
    }, 1000);
    setNow(Date.now());
    window.addEventListener("keydown", onKey);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [summonOffer]);

  if (!summonOffer) return null;
  const secondsLeft = Math.max(0, Math.ceil((summonOffer.expiresAt - now) / 1000));

  return (
    <div
      role="alertdialog"
      aria-label="Summon"
      className="fixed left-1/2 top-20 z-50 flex -translate-x-1/2 flex-col items-center gap-3 rounded-xl bg-black/80 px-5 py-4 text-sm text-white/90 backdrop-blur-sm"
    >
      <p className="text-center">
        <span className="font-semibold text-white">{summonOffer.from || "A guide"}</span> is summoning everyone here.
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => answer(true)}
          className="flex items-center gap-2 rounded-lg bg-white/15 px-3 py-1.5 font-medium text-white hover:bg-white/25"
        >
          <kbd className="rounded border border-white/25 px-1.5 font-mono text-xs">Y</kbd>
          Teleport
        </button>
        <button
          type="button"
          onClick={() => answer(false)}
          className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-white/70 hover:bg-white/10 hover:text-white"
        >
          <kbd className="rounded border border-white/20 px-1.5 font-mono text-xs">N</kbd>
          Ignore
        </button>
      </div>
      <p className="text-xs text-white/40">Closes in {secondsLeft}s</p>
    </div>
  );
}
