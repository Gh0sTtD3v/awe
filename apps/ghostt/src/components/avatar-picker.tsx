"use client";

import { useEffect, useRef, useState } from "react";
import { useStore } from "@/hooks/use-store";
import { useTouchScreen } from "@/hooks/use-touch-screen";
import { getScript } from "../lib/game-script";
import { avatarStore, pickerOrder } from "../lib/avatar-store";
import {
  AVATAR_SCALE_MAX,
  AVATAR_SCALE_MIN,
  AVATAR_SCALE_STEP,
  type AvatarCatalogEntry,
  type AvatarUnlockLabels,
} from "../../shared/avatar-catalog";

/** Whole seconds left on the avatar change cooldown (0 when ready), ticking while it runs. */
function useCooldownSeconds(): number {
  const { cooldownUntil } = useStore(avatarStore);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= cooldownUntil) clearInterval(timer);
    }, 200);
    return () => clearInterval(timer);
  }, [cooldownUntil]);
  return Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
}

const TOGGLE_KEY = "KeyP";

/**
 * Keys belong to someone else: a text field has focus (looking inside shadow
 * roots, where sign-in widgets keep theirs) or another dialog is open, such as
 * the log-in window.
 */
function keysTakenElsewhere(e: KeyboardEvent): boolean {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  const textField =
    (el?.tagName === "INPUT" && (el as HTMLInputElement).type !== "range") ||
    el?.tagName === "TEXTAREA" ||
    el?.tagName === "SELECT" ||
    !!el?.isContentEditable;
  if (textField) {
    return true;
  }
  const target = (e.composedPath()[0] ?? e.target) as Element | null;
  if (target instanceof Element && target.closest('[role="dialog"], [aria-modal="true"], dialog')) return true;
  return !!document.querySelector('[aria-modal="true"], dialog[open]');
}

const picker = () => getScript()?.getAvatarPicker() ?? null;

/** Open the picker (also from the mobile button). */
export function openAvatarPicker() {
  getScript()?.openAvatarPicker();
}

/**
 * The avatar picker overlay, game style: a full-width row of round
 * collectibles across the top (swipe sideways on phones), the preview in the
 * world, its name in big type over the scene, and buttons hovering around it.
 * P toggles it; ←/→ browse, Enter equips, Esc exits.
 */
export function AvatarPicker() {
  const { picker: state } = useStore(avatarStore);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || keysTakenElsewhere(e)) return;
      const open = avatarStore.state.picker.open;

      if (e.code === TOGGLE_KEY && !e.repeat) {
        e.preventDefault();
        if (open) e.stopPropagation();
        if (open) picker()?.close();
        else openAvatarPicker();
        return;
      }
      if (!open) return;

      switch (e.code) {
        case "Escape":
          picker()?.close();
          break;
        case "ArrowLeft":
        case "KeyA":
          picker()?.step(-1);
          break;
        case "ArrowRight":
        case "KeyD":
          picker()?.step(1);
          break;
        case "ArrowUp":
        case "KeyW":
          picker()?.resize(1);
          break;
        case "ArrowDown":
        case "KeyS":
          picker()?.resize(-1);
          break;
        case "Enter":
        case "NumpadEnter":
          if (!e.repeat) picker()?.confirm();
          break;
        default:
          return;
      }
      // Ours alone: Enter mustn't also open the chat, nor Esc close other panels.
      e.preventDefault();
      e.stopPropagation();
    };
    // Capture phase: runs before the other panels' key listeners.
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  if (!state.open) return null;
  return <PickerOverlay />;
}

function PickerOverlay() {
  const store = useStore(avatarStore);
  const { picker: state, unlocked, currentId, currentScale } = store;
  const isTouch = useTouchScreen();
  const order = pickerOrder(store);
  const index = order.findIndex((a) => a.id === state.stagedId);
  const staged = index >= 0 ? order[index] : null;
  const locked = !!staged && !unlocked[staged.id];
  const wearing = state.stagedId === currentId && state.stagedScale === currentScale;
  const cooldown = useCooldownSeconds();
  const coolingDown = cooldown > 0 && !locked && !wearing;

  return (
    <>
      <TurnSurface />

      {/* The collection: every avatar as a round collectible, edge to edge. */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[46] bg-gradient-to-b from-black/70 via-black/35 to-transparent pb-4 pt-6">
        <IconStrip avatars={order} stagedId={state.stagedId} currentId={currentId} unlocked={unlocked} compact={isTouch} />
      </div>

      {/* Side arrows, hovering at the preview's height. */}
      {!isTouch && (
        <>
          <HoverButton
            className="fixed left-[8%] top-1/2 z-[46] -translate-y-1/2"
            delay={0}
            label="Previous avatar"
            onClick={() => picker()?.step(-1)}
            round
          >
            <Chevron dir="left" />
          </HoverButton>
          <HoverButton
            className="fixed right-[8%] top-1/2 z-[46] -translate-y-1/2"
            delay={0.6}
            label="Next avatar"
            onClick={() => picker()?.step(1)}
            round
          >
            <Chevron dir="right" />
          </HoverButton>
        </>
      )}

      {/* Name and status in big type over the scene, buttons floating under it. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[46] flex flex-col items-center bg-gradient-to-t from-black/70 via-black/30 to-transparent px-4 pb-8 pt-24 text-white">
        <SizeGauge scale={state.stagedScale} keys={!isTouch} />

        <div className="mt-5 text-[11px] font-bold uppercase tracking-[0.35em] text-white/60">
          Avatar {index >= 0 ? index + 1 : "–"} / {order.length}
        </div>
        <h2
          key={state.stagedId}
          className="avatar-title avatar-title-in mt-1 max-w-[90vw] truncate text-center text-4xl font-black uppercase italic leading-none tracking-tight sm:text-6xl"
        >
          {staged?.name ?? "Avatar"}
        </h2>

        <div className="mt-3 flex min-h-7 flex-wrap items-center justify-center gap-2">
          {state.loading ? (
            <span className="avatar-loading text-xs font-bold uppercase tracking-[0.3em] text-sky-200">Summoning…</span>
          ) : locked && staged ? (
            <UnlockChips avatar={staged} />
          ) : wearing ? (
            <StatusTag tone="equipped">✓ Equipped</StatusTag>
          ) : (
            <StatusTag tone="preview">Preview · only you see this</StatusTag>
          )}
        </div>

        <div className="pointer-events-auto mt-5 flex items-center gap-4">
          {isTouch && (
            <HoverButton delay={0.3} label="Previous avatar" onClick={() => picker()?.step(-1)} round small>
              <Chevron dir="left" />
            </HoverButton>
          )}
          <HoverButton delay={0.9} label="Exit" onClick={() => picker()?.close()}>
            {!isTouch && <Kbd>Esc</Kbd>}
            Exit
          </HoverButton>
          <HoverButton
            delay={0}
            primary
            disabled={locked || wearing || state.loading || coolingDown}
            label={locked ? "Locked" : coolingDown ? `Equip again in ${cooldown} seconds` : "Equip this avatar"}
            onClick={() => picker()?.confirm()}
          >
            {locked ? (
              <>
                <LockGlyph size={16} /> Locked
              </>
            ) : wearing ? (
              "Equipped"
            ) : coolingDown ? (
              <span className="tabular-nums">Wait {cooldown}s</span>
            ) : (
              <>
                {!isTouch && <Kbd dark>Enter</Kbd>}
                Equip
              </>
            )}
          </HoverButton>
          {isTouch && (
            <HoverButton delay={0.5} label="Next avatar" onClick={() => picker()?.step(1)} round small>
              <Chevron dir="right" />
            </HoverButton>
          )}
        </div>

        {!isTouch && (
          <div className="mt-4 text-[10px] font-semibold uppercase tracking-[0.3em] text-white/35">Drag to turn</div>
        )}
      </div>
    </>
  );
}

/** A button floating in the air: it bobs, and grows when hovered. `delay` staggers the bob. */
function HoverButton({
  children,
  onClick,
  label,
  delay,
  primary,
  disabled,
  round,
  small,
  className = "",
}: {
  children: React.ReactNode;
  onClick: () => void;
  label: string;
  delay: number;
  primary?: boolean;
  disabled?: boolean;
  round?: boolean;
  small?: boolean;
  className?: string;
}) {
  const shape = round
    ? small
      ? "h-12 w-12 justify-center rounded-full"
      : "h-16 w-16 justify-center rounded-full"
    : "h-12 gap-2 rounded-full px-7";
  const look = primary
    ? "bg-gradient-to-b from-white to-sky-100 text-black shadow-[0_10px_30px_rgba(140,220,255,0.45),0_4px_0_rgba(0,0,0,0.35)] disabled:from-white/25 disabled:to-white/15 disabled:text-white/70 disabled:shadow-[0_8px_20px_rgba(0,0,0,0.4)]"
    : "border border-white/25 bg-black/45 text-white shadow-[0_10px_24px_rgba(0,0,0,0.45)] backdrop-blur-md hover:bg-black/60";
  return (
    <div className={`pointer-events-auto avatar-hover ${className}`} style={{ animationDelay: `-${delay}s` }}>
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={`flex select-none items-center text-sm font-black uppercase tracking-[0.15em] transition-transform duration-150 hover:scale-110 active:scale-95 disabled:cursor-not-allowed disabled:hover:scale-100 ${shape} ${look}`}
      >
        {children}
      </button>
    </div>
  );
}

/** The sizes on the gauge, smallest first: one block each. */
const SIZE_STEPS = Array.from(
  { length: Math.round((AVATAR_SCALE_MAX - AVATAR_SCALE_MIN) / AVATAR_SCALE_STEP) + 1 },
  (_, i) => Math.round((AVATAR_SCALE_MIN + i * AVATAR_SCALE_STEP) * 100) / 100,
);

/**
 * Avatar size as a game gauge: a bar of blocks filled up to the size, with a
 * round knob showing the value. Click or drag along it, tap the end blocks,
 * or ↑/↓. Only the preview changes until Equip.
 */
function SizeGauge({ scale, keys }: { scale: number; keys: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const current = SIZE_STEPS.findIndex((s) => Math.abs(s - scale) < 1e-6);
  const index = current < 0 ? SIZE_STEPS.indexOf(1) : current;

  // The block under the pointer, by position along the bar.
  const pick = (clientX: number) => {
    const rect = bar.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const share = Math.min(0.999, Math.max(0, (clientX - rect.left) / rect.width));
    picker()?.setSize(SIZE_STEPS[Math.floor(share * SIZE_STEPS.length)]);
  };

  const end =
    "flex h-7 w-7 shrink-0 items-center justify-center bg-white/15 text-sm font-black text-white/80 transition hover:bg-white/30 active:scale-90 disabled:opacity-25";

  return (
    <div className="pointer-events-auto flex flex-col items-center">
      <div className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.4em] text-white/70 [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]">
        Size
        {keys && <span className="tracking-normal text-white/40">↑ ↓</span>}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Smaller"
          className={`${end} rounded-l-md`}
          disabled={index <= 0}
          onClick={() => picker()?.resize(-1)}
        >
          −
        </button>
        <div
          ref={bar}
          role="slider"
          aria-label="Avatar size"
          aria-valuemin={Math.round(AVATAR_SCALE_MIN * 100)}
          aria-valuemax={Math.round(AVATAR_SCALE_MAX * 100)}
          aria-valuenow={Math.round(scale * 100)}
          aria-valuetext={`${Math.round(scale * 100)}%`}
          className="relative flex h-7 cursor-pointer touch-none items-center gap-[3px]"
          onPointerDown={(e) => {
            dragging.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            pick(e.clientX);
          }}
          onPointerMove={(e) => {
            if (dragging.current === e.pointerId) pick(e.clientX);
          }}
          onPointerUp={() => (dragging.current = null)}
          onPointerCancel={() => (dragging.current = null)}
        >
          {SIZE_STEPS.map((step, i) => (
            <span
              key={step}
              className={`relative flex h-5 w-4 items-center justify-center transition-colors duration-150 sm:w-5 ${
                i <= index
                  ? "bg-white/80 shadow-[0_0_10px_rgba(200,240,255,0.45)]"
                  : "bg-white/15"
              } ${step === 1 ? "outline outline-1 outline-offset-2 outline-white/30" : ""}`}
            >
              {i === index && (
                <span className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-black/70 text-[13px] font-black tabular-nums text-white shadow-[0_0_0_3px_rgba(190,240,255,0.35),0_6px_16px_rgba(0,0,0,0.5)] backdrop-blur-sm">
                  {Math.round(step * 100)}
                </span>
              )}
            </span>
          ))}
        </div>
        <button
          type="button"
          aria-label="Bigger"
          className={`${end} rounded-r-md`}
          disabled={index >= SIZE_STEPS.length - 1}
          onClick={() => picker()?.resize(1)}
        >
          +
        </button>
      </div>
    </div>
  );
}

function Kbd({ children, dark }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <kbd
      className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold normal-case tracking-normal ${
        dark ? "border-black/25 text-black/60" : "border-white/25 text-white/60"
      }`}
    >
      {children}
    </kbd>
  );
}

function StatusTag({ children, tone }: { children: React.ReactNode; tone: "equipped" | "preview" }) {
  return (
    <span
      className={`rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-[0.25em] ${
        tone === "equipped" ? "bg-emerald-400/20 text-emerald-200" : "bg-white/10 text-white/70"
      }`}
    >
      {children}
    </span>
  );
}

/** One chip per way to unlock: a role, the token, or buying it. */
function UnlockChips({ avatar }: { avatar: AvatarCatalogEntry }) {
  // A server older than these labels sends only the one-line description.
  const unlock: AvatarUnlockLabels | undefined = avatar.unlock;
  const chips: { kind: UnlockKind; text: string }[] = unlock
    ? [
        ...unlock.roles.map((text) => ({ kind: "role" as const, text })),
        ...(unlock.token ? [{ kind: "token" as const, text: `Hold ${unlock.token}` }] : []),
        ...(unlock.price ? [{ kind: "purchase" as const, text: `${unlock.price} · shop soon` }] : []),
      ]
    : avatar.accessLabel
      ? [{ kind: "role" as const, text: avatar.accessLabel }]
      : [];
  return (
    <>
      <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.25em] text-amber-200">
        <LockGlyph size={13} /> Unlock with
      </span>
      {chips.length === 0 && <UnlockChip kind="role" text="Administrators only" />}
      {chips.map((chip, i) => (
        <span key={`${chip.kind}-${chip.text}`} className="flex items-center gap-2">
          {i > 0 && <span className="text-[10px] font-bold uppercase text-white/40">or</span>}
          <UnlockChip kind={chip.kind} text={chip.text} />
        </span>
      ))}
    </>
  );
}

type UnlockKind = "role" | "token" | "purchase";

const UNLOCK_STYLE: Record<UnlockKind, string> = {
  role: "border-violet-300/40 bg-violet-400/15 text-violet-100",
  token: "border-amber-300/40 bg-amber-400/15 text-amber-100",
  purchase: "border-emerald-300/40 bg-emerald-400/15 text-emerald-100",
};

function UnlockChip({ kind, text }: { kind: UnlockKind; text: string }) {
  return (
    <span className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${UNLOCK_STYLE[kind]}`}>
      <UnlockIcon kind={kind} />
      {text}
    </span>
  );
}

function UnlockIcon({ kind, size = 13 }: { kind: UnlockKind; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (kind === "role") {
    // Crown: a role.
    return (
      <svg {...common} aria-hidden>
        <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z" />
      </svg>
    );
  }
  if (kind === "token") {
    // Coin: hold the token.
    return (
      <svg {...common} aria-hidden>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5v9M9.5 9.5h3.75a1.75 1.75 0 010 3.5h-2.5a1.75 1.75 0 000 3.5H14.5" />
      </svg>
    );
  }
  // Tag: buy it.
  return (
    <svg {...common} aria-hidden>
      <path d="M3 12V4h8l10 10-8 8L3 12z" />
      <circle cx="7.5" cy="8.5" r="1.3" fill="currentColor" />
    </svg>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

/** Drag anywhere on the world to turn the preview. */
/** A flick counts as a swipe: at least this far (px)... */
const SWIPE_MIN_PX = 50;
/** ...within this long (ms)... */
const SWIPE_MAX_MS = 350;
/** ...and mostly sideways (horizontal travel over vertical). */
const SWIPE_RATIO = 1.5;

function TurnSurface() {
  const last = useRef<{
    id: number;
    x: number;
    startX: number;
    startY: number;
    startAt: number;
    touch: boolean;
  } | null>(null);
  const end = (e: React.PointerEvent, cancelled: boolean) => {
    const drag = last.current;
    last.current = null;
    picker()?.drag(0, false);
    if (!drag || drag.id !== e.pointerId || cancelled || !drag.touch) return;

    // Touch screens: a quick sideways flick browses, like a carousel
    // (swipe left for the next avatar). A slow drag only turns the preview.
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const quick = performance.now() - drag.startAt <= SWIPE_MAX_MS;
    if (quick && Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) >= Math.abs(dy) * SWIPE_RATIO) {
      picker()?.step(dx < 0 ? 1 : -1);
    }
  };
  return (
    <div
      className="fixed inset-0 z-[44] cursor-grab active:cursor-grabbing"
      style={{ touchAction: "none" }}
      onPointerDown={(e) => {
        last.current = {
          id: e.pointerId,
          x: e.clientX,
          startX: e.clientX,
          startY: e.clientY,
          startAt: performance.now(),
          touch: e.pointerType === "touch" || e.pointerType === "pen",
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        picker()?.drag(0, true);
      }}
      onPointerMove={(e) => {
        if (last.current?.id !== e.pointerId) return;
        picker()?.drag(e.clientX - last.current.x, true);
        last.current.x = e.clientX;
      }}
      onPointerUp={(e) => end(e, false)}
      onPointerCancel={(e) => end(e, true)}
    />
  );
}

function IconStrip({
  avatars,
  stagedId,
  currentId,
  unlocked,
  compact,
}: {
  avatars: AvatarCatalogEntry[];
  stagedId: string;
  currentId: string;
  unlocked: Record<string, boolean>;
  compact: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const icons = useRef(new Map<string, HTMLButtonElement>());

  // Keep the staged avatar in view as the selection moves.
  useEffect(() => {
    icons.current.get(stagedId)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [stagedId]);

  // A mouse wheel scrolls the row sideways.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const size = compact ? 56 : 68;

  return (
    <div
      ref={scroller}
      className="pointer-events-auto w-full snap-x overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={{
        touchAction: "pan-x",
        // Collectibles fade out at the screen edges, hinting there are more.
        maskImage: "linear-gradient(to right, transparent, black 6%, black 94%, transparent)",
        WebkitMaskImage: "linear-gradient(to right, transparent, black 6%, black 94%, transparent)",
      }}
    >
      {/* Room on every side for the selected one's glow (about 40px) and its
          grow: a sideways-scrolling row clips whatever sticks out of it. */}
      <div
        className={`mx-auto flex w-max items-start py-10 ${compact ? "gap-3" : "gap-5"}`}
        style={{ paddingInline: "max(6vw, 48px)" }}
      >
        {avatars.map((avatar) => (
          <Collectible
            key={avatar.id}
            avatar={avatar}
            size={size}
            staged={avatar.id === stagedId}
            current={avatar.id === currentId}
            locked={!unlocked[avatar.id]}
            ref={(el) => {
              if (el) icons.current.set(avatar.id, el);
              else icons.current.delete(avatar.id);
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** One avatar as a round collectible: its picture, its name, and a lock if it isn't yours yet. */
function Collectible({
  avatar,
  size,
  staged,
  current,
  locked,
  ref,
}: {
  avatar: AvatarCatalogEntry;
  size: number;
  staged: boolean;
  current: boolean;
  locked: boolean;
  ref: (el: HTMLButtonElement | null) => void;
}) {
  const [broken, setBroken] = useState(false);
  const initials = avatar.name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const how = avatar.accessLabel ? ` (unlock: ${avatar.accessLabel})` : "";

  return (
    <button
      ref={ref}
      type="button"
      title={locked ? `${avatar.name}: locked${how}` : avatar.name}
      aria-label={locked ? `${avatar.name}, locked` : avatar.name}
      aria-pressed={staged}
      onClick={() => picker()?.preview(avatar.id)}
      className="group flex shrink-0 snap-center flex-col items-center gap-1.5 focus:outline-none"
      style={{ width: size + 12 }}
    >
      <span
        className={`relative block rounded-full transition-transform duration-200 ${
          staged ? "avatar-glow scale-110" : "group-hover:-translate-y-1 group-hover:scale-105"
        }`}
        style={{ width: size, height: size }}
      >
        {/* Rim: ice when selected, violet-blue when you have it, steel when locked. */}
        <span
          className={`absolute inset-0 rounded-full p-[3px] ${
            locked
              ? "bg-gradient-to-b from-zinc-400/70 to-zinc-700/70"
              : staged
                ? "bg-gradient-to-b from-white via-sky-200 to-cyan-400"
                : "bg-gradient-to-b from-violet-300 via-indigo-500 to-blue-700"
          }`}
        >
          <span className="block h-full w-full overflow-hidden rounded-full bg-zinc-900">
            {avatar.image && !broken ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatar.image}
                alt=""
                loading="lazy"
                draggable={false}
                onError={() => setBroken(true)}
                className={`h-full w-full object-cover ${locked ? "opacity-45 grayscale" : ""}`}
              />
            ) : (
              <span
                className={`flex h-full w-full items-center justify-center text-base font-black text-white/80 ${locked ? "opacity-45" : ""}`}
              >
                {initials || "?"}
              </span>
            )}
          </span>
        </span>

        {locked && (
          <span
            className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-zinc-900 bg-zinc-200 text-zinc-900 shadow-md"
            aria-hidden
          >
            <LockGlyph size={12} />
          </span>
        )}
        {current && !locked && (
          <span
            className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-zinc-900 bg-emerald-400 text-[11px] font-black text-zinc-900 shadow-md"
            aria-label="Equipped"
          >
            ✓
          </span>
        )}
      </span>
      <span
        className={`w-full truncate text-center text-[10px] font-bold uppercase tracking-wider [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] ${
          staged ? "text-white" : locked ? "text-white/60" : "text-white/80"
        }`}
      >
        {avatar.name}
      </span>
    </button>
  );
}

function LockGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
      <rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor" stroke="none" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
