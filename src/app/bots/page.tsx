"use client";

/**
 * Bot fleet.
 *
 * 2026-11-29. The bot list used to be a hardcoded `BOTS` array in this file, one of six such lists
 * that had drifted out of agreement with each other and with the supervisor. It now maps over the
 * registry delivered by /api/bots, so adding a bot to bots/registry.json is all it takes for a card
 * to appear here.
 *
 * The Pause button also used to render its state from the config it had just commanded, which is why
 * it always looked like it had worked even though no bot read that key. It now calls the real
 * pause/resume route and shows the status the fleet actually reports back.
 */

import React, { useState } from "react";
import Link from "next/link";
import { Settings, Play, Square, ArrowRight, AlertTriangle, Loader2 } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { WinRateArc } from "@/components/widgets/WinRateArc";
import { ConfigModal } from "@/components/ConfigModal";
import { Badge, PageHeader, Tile, money, pnlClass } from "@/components/ui";

export default function BotsPage() {
  const { bots, telemetry, toggleBotEnabled, fleetSource, fleetNote } = useLive();
  const [configTarget, setConfigTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string>("");

  const onToggle = async (botId: string) => {
    setBusy(botId);
    setActionError("");
    const res = await toggleBotEnabled(botId);
    if (!res.ok) setActionError(res.error ?? "The pause request failed.");
    setBusy(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Bot Fleet"
        sub="Defined by bots/registry.json - add a bot there and its card appears here"
      />

      {fleetNote && (
        <div className="card flex items-start gap-2 p-3">
          <AlertTriangle size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-warn" />
          <p className="text-xs leading-snug text-label">
            {fleetNote}
            {fleetSource && <span className="micro ml-1">(source: {fleetSource})</span>}
          </p>
        </div>
      )}

      {actionError && (
        <div className="card flex items-start gap-2 p-3">
          <AlertTriangle size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sell" />
          <p className="text-xs leading-snug text-sell">{actionError}</p>
        </div>
      )}

      {bots.length === 0 ? (
        <div className="card p-6 text-center text-xs text-label">
          No bots loaded. Set <span className="mono">VPS_API_URL</span> to the tunnel URL, or run this
          app beside <span className="mono">bots/registry.json</span>.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {bots.map((meta) => {
            const bot = telemetry[meta.bot_id];
            const wins = bot?.stats?.wins ?? 0;
            const losses = bot?.stats?.losses ?? 0;
            const total = wins + losses;
            const winRate = total > 0 ? (wins / total) * 100 : 0;
            // Straight from the fleet report, not from the command we sent.
            const isPaused = meta.enabled === false || meta.status === "PAUSED";
            const status = meta.status ?? bot?.status ?? "UNKNOWN";
            const net = bot?.stats?.net_pnl ?? 0;
            const editable = meta.config_editable !== false;

            return (
              <section key={meta.bot_id} className="card flex flex-col gap-4 p-4">
                <div className="flex items-start gap-3">
                  <WinRateArc winRate={winRate} size={46} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-fg">{meta.name}</h2>
                      <Badge>MAGIC {meta.magic}</Badge>
                      {meta.engine === "mql5" && <Badge>MQL5 EA</Badge>}
                    </div>
                    <div className="num mt-1 text-2xs text-label">
                      {meta.symbol} · {meta.engine === "mql5" ? "MQL5_EA" : "PYTHON_BOT"}
                    </div>
                  </div>
                  <Badge
                    tone={
                      isPaused
                        ? "warn"
                        : status === "OFFLINE" || status === "UNKNOWN"
                        ? "neutral"
                        : "buy"
                    }
                    className="ml-auto shrink-0"
                  >
                    {isPaused ? "PAUSED" : status}
                  </Badge>
                </div>

                <p className="text-xs leading-snug text-label">{meta.description}</p>

                {meta.expect_low_win_rate && (
                  <p className="micro leading-snug text-warn">
                    Low win rate by design - this strategy backtests around 25% with long losing
                    streaks. A red run is its normal shape, not a fault.
                  </p>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <Tile k="W / L" v={`${wins}W / ${losses}L`} />
                  <Tile k="Profit factor" v={bot?.stats?.profit_factor == null ? "—" : bot.stats.profit_factor.toFixed(2)} />
                  <Tile k="Net P&L" v={money(net)} cls={pnlClass(net)} />
                </div>

                <div className="mt-auto flex items-center gap-2 border-t border-line pt-3">
                  <button
                    onClick={() => onToggle(meta.bot_id)}
                    disabled={busy === meta.bot_id}
                    className="btn"
                    title={
                      isPaused
                        ? `Resume ${meta.name}`
                        : `Pause ${meta.name} - blocks new entries, keeps managing any open position`
                    }
                  >
                    {busy === meta.bot_id ? (
                      <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                    ) : !isPaused ? (
                      <Square size={13} strokeWidth={1.5} />
                    ) : (
                      <Play size={13} strokeWidth={1.5} />
                    )}
                    <span>{!isPaused ? "Pause" : "Start"}</span>
                  </button>
                  <button
                    onClick={() => setConfigTarget(meta.bot_id)}
                    className="btn"
                    title={
                      editable
                        ? "Edit strategy parameters"
                        : meta.config_note ?? "Settings are edited in MT5"
                    }
                  >
                    <Settings size={13} strokeWidth={1.5} />
                    <span>{editable ? "Config" : "Settings"}</span>
                  </button>
                  <Link href={`/bots/${meta.bot_id}`} className="chip ml-auto">
                    <span>Trades</span>
                    <ArrowRight size={12} strokeWidth={1.5} />
                  </Link>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {configTarget && (
        <ConfigModal
          botId={configTarget}
          codeName={bots.find((b) => b.bot_id === configTarget)?.name ?? configTarget}
          open={Boolean(configTarget)}
          onClose={() => setConfigTarget(null)}
        />
      )}
    </div>
  );
}
