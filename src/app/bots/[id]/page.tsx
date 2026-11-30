"use client";

import React, { useState, use } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Settings,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  Play,
  Square,
} from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { WinRateArc } from "@/components/widgets/WinRateArc";
import { ConfigModal } from "@/components/ConfigModal";
import { TradeForensicDrawer } from "@/components/TradeForensicDrawer";
import {
  Badge,
  Empty,
  ErrorNote,
  Panel,
  StatusDot,
  Tile,
  money,
  plain,
  pnlClass,
} from "@/components/ui";
import type { BotTrade } from "@/lib/types";

export default function BotDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { telemetry, trades, bots, toggleBotEnabled } = useLive();
  const [configOpen, setConfigOpen] = useState(false);
  const [selectedTrade, setSelectedTrade] = useState<BotTrade | null>(null);
  const [activeTab, setActiveTab] = useState<"trades" | "terminal">("trades");

  const bot = telemetry[id];
  const botTrades = trades.filter((t) => t.bot_id === id);
  const stats = bot?.stats;
  // 2026-11-29: the name used to come from a hardcoded map in this file, which is also where the old
  // "Vanguard v2.2" mislabelling lived. It comes from bots/registry.json now.
  const meta = bots.find((b) => b.bot_id === id);
  const name = meta?.name ?? id;
  // Pause state is what the FLEET reports, not the command we sent. The old version read back its
  // own write, which is why the button always looked like it had worked.
  const isPaused = meta?.enabled === false || meta?.status === "PAUSED";
  const status = meta?.status ?? bot?.status ?? "UNKNOWN";
  const net = stats?.net_pnl ?? 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Hero: the dial, the name, the four numbers that decide whether this engine stays on. */}
      <header className="card flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
        <div className="flex min-w-0 items-start gap-4">
          <WinRateArc winRate={stats?.win_rate ?? 0} size={56} />
          <div className="min-w-0">
            <Link
              href="/bots"
              className="mono inline-flex items-center gap-1.5 text-2xs text-label hover:text-fg"
            >
              <ArrowLeft size={12} strokeWidth={1.5} />
              <span>Back to fleet</span>
            </Link>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="mono text-md font-semibold text-fg">{name}</h1>
              <Badge>{meta?.symbol ?? bot?.symbol ?? "—"}</Badge>
              <Badge>MAGIC {meta?.magic ?? "—"}</Badge>
              <span className="mono inline-flex items-center gap-1.5 text-2xs text-label">
                <StatusDot
                  tone={
                    isPaused ? "warn" : status === "OFFLINE" || status === "UNKNOWN" ? "neutral" : "buy"
                  }
                />
                {status}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 lg:ml-auto">
          <button
            onClick={() => toggleBotEnabled(id)}
            className="btn"
            title={isPaused ? `Start ${name}` : `Pause ${name}`}
          >
            {!isPaused ? <Square size={13} strokeWidth={1.5} /> : <Play size={13} strokeWidth={1.5} />}
            <span>{!isPaused ? "Pause bot" : "Start bot"}</span>
          </button>
          <button onClick={() => setConfigOpen(true)} className="btn">
            <Settings size={13} strokeWidth={1.5} />
            <span>Configure</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Tile k="Net P&L" v={money(net)} cls={pnlClass(net)} />
        <Tile k="Record" v={`${stats?.wins ?? 0}W / ${stats?.losses ?? 0}L`} />
        <Tile k="Profit factor" v={(stats?.profit_factor ?? 0).toFixed(2)} />
        <Tile
          k="Best / worst"
          v={money(stats?.best ?? 0)}
          cls="text-buy"
          sub={`worst ${money(stats?.worst ?? 0)}`}
        />
      </div>

      <div className="seg self-start" role="tablist" aria-label="Bot view">
        <button
          role="tab"
          aria-selected={activeTab === "trades"}
          data-active={activeTab === "trades"}
          onClick={() => setActiveTab("trades")}
        >
          Executed trades ({botTrades.length})
        </button>
        <button
          role="tab"
          aria-selected={activeTab === "terminal"}
          data-active={activeTab === "terminal"}
          onClick={() => setActiveTab("terminal")}
        >
          Telemetry console
        </button>
      </div>

      {activeTab === "terminal" ? (
        <Panel
          title={`Engine state: ${status}`}
          right={
            <span className="micro">
              Updated {bot?.updated_at ? new Date(bot.updated_at).toLocaleTimeString() : "—"}
            </span>
          }
        >
          <div className="mono flex flex-col gap-2 text-xs text-label">
            <div>
              Last signal: <span className="text-fg">{bot?.last_signal || "none"}</span>
            </div>
            {bot?.error_log && <ErrorNote>{bot.error_log}</ErrorNote>}
          </div>
        </Panel>
      ) : botTrades.length === 0 ? (
        <Panel bodyClass="p-0">
          <Empty>No executed trades for {name} in the last 30 days.</Empty>
        </Panel>
      ) : (
        /* 2026-11-29 (Caleb): the trade list used to grow down the page, so inspecting one bot meant
           scrolling the whole document past dozens of cards. It lives in a fixed box now, about four
           rows tall, with its own scroll. `scrollbar-hide` keeps the wheel and trackpad working while
           hiding the bar itself, which is the same treatment the config modal already used. */
        <div
          className="scrollbar-hide max-h-[22rem] overflow-y-auto pr-0.5"
          role="region"
          aria-label={`Executed trades for ${name}, scrollable`}
          tabIndex={0}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {botTrades.map((t) => {
            const isWin = t.net_pnl > 0;
            return (
              <button
                key={t.ticket}
                onClick={() => setSelectedTrade(t)}
                className="card flex cursor-pointer flex-col gap-3 p-4 text-left transition-colors hover:border-line-strong"
              >
                <div className="flex items-start gap-3">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex items-center gap-2">
                      <Badge tone={t.side === "BUY" ? "buy" : "sell"}>
                        {t.side === "BUY" ? (
                          <ArrowUpRight size={11} strokeWidth={2} />
                        ) : (
                          <ArrowDownRight size={11} strokeWidth={2} />
                        )}
                        {t.side}
                      </Badge>
                      <span className="micro">#{t.ticket}</span>
                    </div>
                    <div className="num text-2xs text-label">
                      {plain(t.entry_price)} → {plain(t.exit_price)}
                    </div>
                  </div>
                  <div className={`num ml-auto text-md font-semibold ${pnlClass(t.net_pnl)}`}>
                    {money(t.net_pnl)}
                  </div>
                </div>

                <div className="flex items-center gap-2 border-t border-line pt-2.5">
                  <span className="micro inline-flex items-center gap-1">
                    <Clock size={11} strokeWidth={1.5} />
                    {t.dur_sec ?? 0}s · {t.lots} lot
                  </span>
                  <span className="micro ml-auto text-label">
                    {isWin ? "Won" : "Lost"} · inspect →
                  </span>
                </div>
              </button>
              );
            })}
          </div>
          {botTrades.length > 4 && (
            <p className="micro sticky bottom-0 bg-gradient-to-t from-surface to-transparent pt-3 text-center">
              {botTrades.length} trades - scroll inside this panel for the rest
            </p>
          )}
        </div>
      )}

      <ConfigModal botId={id} codeName={name} open={configOpen} onClose={() => setConfigOpen(false)} />

      <TradeForensicDrawer trade={selectedTrade} onClose={() => setSelectedTrade(null)} />
    </div>
  );
}
