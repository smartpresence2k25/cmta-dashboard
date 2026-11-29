"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Home,
  CandlestickChart,
  Bot,
  Trophy,
  NotebookPen,
  Menu,
  X,
  Settings,
} from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { StatusDot, plain } from "@/components/ui";

const NAV_ITEMS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/charts", label: "Charts", icon: CandlestickChart },
  { href: "/bots", label: "Bot Fleet", icon: Bot },
  { href: "/scoreboard", label: "Scoreboard", icon: Trophy },
  { href: "/notes", label: "Obsidian Notes", icon: NotebookPen },
  { href: "/bots/vanguard", label: "Vanguard v2.2", icon: Bot },
  { href: "/bots/vanguard-v21", label: "Vanguard v2.1", icon: Bot },
  { href: "/bots/mql5-cand80-gold", label: "GG CAND-80 v1.1", icon: Bot },
  { href: "/bots/gg-original", label: "GG CAND-80 v1.0", icon: Bot },
];

/** One bot in the rail: initials in a ring, lit only when the engine is actually running. */
function RailBot({
  href,
  initials,
  label,
  active,
  openCount,
}: {
  href: string;
  initials: string;
  label: string;
  active: boolean;
  openCount: number;
}) {
  return (
    <Link href={href} title={label} className="group flex flex-col items-center gap-1">
      <span
        className={`mono grid size-8 place-items-center rounded-full border text-2xs font-bold transition-colors ${
          active
            ? "border-lime/70 bg-cell text-fg"
            : "border-line bg-void text-faint"
        }`}
      >
        {initials}
      </span>
      <span className="micro group-hover:text-fg">{openCount > 0 ? `${openCount} open` : "flat"}</span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const { account, telemetry, connected, localMt5Connected, schemaMissing } = useLive();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && ["1", "2", "3", "4", "5"].includes(e.key)) {
        e.preventDefault();
        const idx = Number(e.key) - 1;
        if (NAV_ITEMS[idx]) router.push(NAV_ITEMS[idx].href);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    if (menuOpen) document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [menuOpen]);

  if (pathname === "/login") {
    return <div className="min-h-screen bg-void text-fg">{children}</div>;
  }

  const ggPos = telemetry["mql5-cand80-gold"]?.open_positions?.length ?? 0;
  const ggOrigPos = telemetry["gg-original"]?.open_positions?.length ?? 0;
  const vgPos = telemetry["vanguard"]?.open_positions?.length ?? 0;
  const vg21Pos = telemetry["vanguard-v21"]?.open_positions?.length ?? 0;
  const ggActive = telemetry["mql5-cand80-gold"]?.status !== "PAUSED";
  const ggOrigActive = telemetry["gg-original"]?.status !== "PAUSED";
  const vgActive = telemetry["vanguard"]?.status !== "PAUSED";
  const vg21Active = telemetry["vanguard-v21"]?.status !== "PAUSED";
  const linkTone = localMt5Connected || connected ? "buy" : "warn";
  const linkLabel = localMt5Connected
    ? "MT5 local connected"
    : connected
      ? "Supabase live"
      : "Connecting — numbers may be stale";

  return (
    <div className="flex min-h-screen bg-void text-fg">
      {/* Desktop rail: v2's column of grey cells with hairline dividers, white active cell */}
      <aside
        className="sticky top-0 z-30 hidden h-screen w-14 shrink-0 flex-col items-center justify-between border-r border-line bg-surface py-3 md:flex"
        aria-label="CMTA navigation"
      >
        <div className="flex w-full flex-col items-center gap-3">
          <Link
            href="/"
            className="mono py-0.5 text-2xs font-bold tracking-[0.2em] text-fg hover:text-white"
          >
            CMTA
          </Link>

          <nav className="cells" aria-label="Pages">
            {NAV_ITEMS.slice(0, 5).map((item) => {
              const Icon = item.icon;
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? "page" : undefined}
                  data-active={active}
                >
                  <Icon size={16} strokeWidth={active ? 2 : 1.5} />
                </Link>
              );
            })}
          </nav>

          <div className="my-0.5 h-px w-6 bg-line" />
          <div className="micro uppercase tracking-wide">Bots</div>

          <div className="flex flex-col items-center gap-3">
            <RailBot
              href="/bots/mql5-cand80-gold"
              initials="G1"
              label="GG CAND-80 v1.1"
              active={ggActive}
              openCount={ggPos}
            />
            <RailBot
              href="/bots/gg-original"
              initials="G0"
              label="GG CAND-80 v1.0"
              active={ggOrigActive}
              openCount={ggOrigPos}
            />
            <RailBot
              href="/bots/vanguard"
              initials="V2"
              label="Vanguard v2.2"
              active={vgActive}
              openCount={vgPos}
            />
            <RailBot
              href="/bots/vanguard-v21"
              initials="V1"
              label="Vanguard v2.1"
              active={vg21Active}
              openCount={vg21Pos}
            />
          </div>
        </div>

        <div className="flex flex-col items-center gap-2">
          <StatusDot tone={linkTone} title={linkLabel} />
          <Link
            href="/bots"
            title="Settings and configs"
            aria-label="Settings and configs"
            className="icon-btn"
          >
            <Settings size={16} strokeWidth={1.5} />
          </Link>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar. No bottom navbar — the chart needs the height. */}
        <header className="sticky top-0 z-40 flex h-11 items-center justify-between border-b border-line bg-surface px-3 md:hidden">
          <div className="flex items-center gap-2" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((o) => !o)}
              className="icon-btn"
              aria-label="Navigation menu"
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X size={16} strokeWidth={1.5} /> : <Menu size={16} strokeWidth={1.5} />}
            </button>
            <Link href="/" className="mono text-xs font-bold tracking-[0.2em] text-fg">
              CMTA
            </Link>

            {menuOpen && (
              <div className="card absolute left-3 top-11 z-50 w-52 p-1.5" role="menu">
                <div className="scrollbar-hide max-h-[192px] space-y-0.5 overflow-y-auto">
                  {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active =
                      item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        data-active={active}
                        className={`mono flex items-center gap-2 rounded-control px-2.5 py-2 text-xs transition-colors ${
                          active
                            ? "bg-cell font-semibold text-fg"
                            : "text-label hover:bg-surface2 hover:text-fg"
                        }`}
                      >
                        <Icon size={14} strokeWidth={1.5} className="shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="micro">
              EQ <span className="num font-semibold text-fg">{plain(account.equity)}</span>
            </span>
            <StatusDot tone={linkTone} title={linkLabel} />
          </div>
        </header>

        {schemaMissing && (
          <div className="mono border-b border-warn/30 bg-warn/10 px-3 py-1.5 text-2xs text-warn">
            Supabase tables missing — run <strong>VPS_Deploy_Bundle/SUPABASE_SCHEMA.sql</strong>.
          </div>
        )}

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-3 sm:p-4">{children}</main>
      </div>
    </div>
  );
}
