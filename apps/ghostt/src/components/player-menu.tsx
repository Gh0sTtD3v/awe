"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PlayerInfo, SelfAccess } from "@/lib/info-store";
import { getScript } from "@/lib/game-script";

const MENU_WIDTH = 220;
const SUBMENU_WIDTH = 236;
const GAP = 8;
const EDGE = 8;

/**
 * Where the menu opens: above a button, right edges aligned, or at the
 * pointer for a right-click. It always grows upward from `y`.
 */
export interface MenuAnchor {
  x: number;
  y: number;
  from: "button" | "cursor";
}

/** What the local player may do to this one; mirrors the server, which re-checks. */
export interface PlayerMenuAbilities {
  canAssign: boolean;
  canMute: boolean;
  canKick: boolean;
  canBan: boolean;
}

/**
 * Discord-style user menu, opened from a player's Manage button. Grows upward
 * from the button and covers the info card with a backdrop, so the card stays
 * frozen while the menu is open. New actions go in the item list; anything
 * with options of its own opens a side panel like Roles.
 */
export function PlayerMenu({
  player,
  anchor,
  roles,
  abilities,
  onClose,
}: {
  player: PlayerInfo;
  anchor: MenuAnchor;
  roles: SelfAccess["roles"];
  abilities: PlayerMenuAbilities;
  onClose: () => void;
}) {
  const { canAssign, canMute, canKick, canBan } = abilities;
  const menuRef = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState<"roles" | null>(null);
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null);

  useLayoutEffect(() => {
    if (menuRef.current) setMenuRect(menuRef.current.getBoundingClientRect());
  }, [submenu]);

  // Esc closes the side panel first, then the menu. Resizing moves the anchor, so close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (submenu) setSubmenu(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [submenu, onClose]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  const vw = typeof window === "undefined" ? 1024 : window.innerWidth;
  const vh = typeof window === "undefined" ? 768 : window.innerHeight;
  const start = anchor.from === "button" ? anchor.x - MENU_WIDTH : anchor.x;
  const left = Math.min(Math.max(start, EDGE), vw - MENU_WIDTH - EDGE);
  const bottom = vh - anchor.y + (anchor.from === "button" ? GAP : 2);
  const moderator = canAssign || canMute || canKick || canBan;

  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };
  const name = player.name || "Guest";

  return createPortal(
    <>
      {/* Freezes the info card underneath; a click outside closes the menu. */}
      <div
        className="fixed inset-0 z-[60] bg-black/30"
        onPointerDown={(e) => {
          e.preventDefault();
          onClose();
        }}
        onContextMenu={(e) => e.preventDefault()}
        aria-hidden
      />

      <div
        ref={menuRef}
        role="menu"
        aria-label={`Manage ${name}`}
        className="fixed z-[61] overflow-y-auto rounded-xl py-1.5 text-[13px] text-[#e8e8e8] shadow-[0_18px_48px_rgb(0_0_0/0.6),0_0_0_1px_rgb(255_255_255/0.08)] [scrollbar-width:thin]"
        style={{ left, bottom, width: MENU_WIDTH, maxHeight: anchor.y - GAP - EDGE, background: "rgb(24 24 24)" }}
      >
        <MenuItem onClick={act(() => void getScript()?.teleportToPlayer(player.sessionId))}>Teleport</MenuItem>

        {moderator && roles.length > 0 && (
          <>
            <Divider />
            <MenuItem
              hasSubmenu
              active={submenu === "roles"}
              onClick={() => setSubmenu((s) => (s === "roles" ? null : "roles"))}
            >
              Roles
            </MenuItem>
          </>
        )}

        {(canKick || canBan || canMute) && <Divider />}
        {canKick && (
          <MenuItem danger onClick={act(() => getScript()?.kickPlayer(player.sessionId))}>
            Kick
          </MenuItem>
        )}
        {canBan && (
          <MenuItem
            danger
            disabled={!player.hasAccount}
            title={player.hasAccount ? undefined : "Guests have no account to ban. Kick them instead."}
            onClick={act(() => getScript()?.banPlayer(player.sessionId))}
          >
            Ban
          </MenuItem>
        )}
        {canMute && (
          <MenuItem onClick={act(() => getScript()?.mutePlayer(player.sessionId, !player.voiceMuted))}>
            {player.voiceMuted ? "Unmute" : "Mute"}
          </MenuItem>
        )}

        <Divider />
        <div className="flex items-center gap-2.5 px-3 pb-1 pt-1.5">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ background: player.roleColor || "rgb(255 255 255 / 0.3)" }}
          />
          <div className="min-w-0">
            <p className="truncate font-medium text-white">{name}</p>
            <p className="truncate text-[11px] text-white/40">
              {player.roleName || "Everyone"}
              {player.tempRoles && " · this visit"}
              {!player.hasAccount && !player.tempRoles && " · guest"}
            </p>
          </div>
        </div>
      </div>

      {submenu === "roles" && menuRect && (
        <RolesPanel player={player} roles={roles} canAssign={canAssign} menuRect={menuRect} vw={vw} vh={vh} />
      )}
    </>,
    document.body,
  );
}

/** Side panel next to the menu: every role, checked if held, greyed out if you can't change it. */
function RolesPanel({
  player,
  roles,
  canAssign,
  menuRect,
  vw,
  vh,
}: {
  player: PlayerInfo;
  roles: SelfAccess["roles"];
  canAssign: boolean;
  menuRect: DOMRect;
  vw: number;
  vh: number;
}) {
  // To the right of the menu, or to its left when there's no room.
  const right = menuRect.right + GAP;
  const left = right + SUBMENU_WIDTH <= vw - EDGE ? right : Math.max(EDGE, menuRect.left - GAP - SUBMENU_WIDTH);
  const guest = !player.hasAccount;

  return (
    <div
      role="menu"
      aria-label={`Roles for ${player.name || "guest"}`}
      className="fixed z-[61] flex flex-col rounded-xl py-1.5 text-[13px] text-[#e8e8e8] shadow-[0_18px_48px_rgb(0_0_0/0.6),0_0_0_1px_rgb(255_255_255/0.08)]"
      style={{
        left,
        bottom: vh - menuRect.bottom,
        width: SUBMENU_WIDTH,
        maxHeight: Math.min(340, menuRect.bottom - EDGE),
        background: "rgb(24 24 24)",
      }}
    >
      <p className="shrink-0 px-3 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-white/35">Roles</p>
      {guest && canAssign && (
        <p className="shrink-0 px-3 pb-1.5 text-[11px] leading-snug text-white/40">
          Guests keep these for this visit only. They end when the guest leaves or signs in.
        </p>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-color:rgb(255_255_255/0.18)_transparent] [scrollbar-width:thin]">
        {roles.map((r) => {
          const has = player.roleIds.includes(r.id);
          const enabled = canAssign && r.assignable;
          return (
            <li key={r.id}>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={has}
                disabled={!enabled}
                title={enabled ? (has ? `Remove ${r.name}` : `Give ${r.name}`) : canAssign ? "Not below your highest role" : "You need Manage Members"}
                onClick={() => getScript()?.setPlayerRole(player.sessionId, r.id, !has)}
                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left focus-visible:bg-white/[0.08] focus-visible:outline-none ${
                  enabled ? "text-white/90 hover:bg-white/[0.07]" : "cursor-not-allowed text-white/30"
                }`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color, opacity: enabled ? 1 : 0.4 }} />
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <Check on={has} enabled={enabled} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function MenuItem({
  children,
  onClick,
  danger = false,
  disabled = false,
  hasSubmenu = false,
  active = false,
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  hasSubmenu?: boolean;
  active?: boolean;
  title?: string;
}) {
  const tone = disabled
    ? "cursor-not-allowed text-white/25"
    : danger
      ? "text-[#ff9b9b] hover:bg-[#ff6b6b]/15 focus-visible:bg-[#ff6b6b]/15"
      : `text-white/90 hover:bg-white/[0.07] focus-visible:bg-white/[0.08] ${active ? "bg-white/[0.08]" : ""}`;
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup={hasSubmenu || undefined}
      aria-expanded={hasSubmenu ? active : undefined}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`mx-1.5 flex w-[calc(100%-12px)] items-center rounded-md px-2 py-1.5 text-left focus-visible:outline-none ${tone}`}
    >
      <span className="flex-1">{children}</span>
      {hasSubmenu && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden className="text-white/40">
          <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}

function Divider() {
  return <div className="mx-3 my-1 h-px bg-white/[0.07]" />;
}

function Check({ on, enabled }: { on: boolean; enabled: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border ${
        on
          ? enabled
            ? "border-white bg-white text-black"
            : "border-white/30 bg-white/30 text-black"
          : enabled
            ? "border-white/30"
            : "border-white/10"
      }`}
    >
      {on && (
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
          <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}
