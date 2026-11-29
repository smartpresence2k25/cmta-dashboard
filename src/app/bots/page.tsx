"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Settings, Play, Square, ArrowRight } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { WinRateArc } from "@/components/widgets/WinRateArc";
import { ConfigModal } from "@/components/ConfigModal";
import { Badge, PageHeader, Tile, money, pnlClass } from "@/components/ui";

/** Static identity of each engine. No colour per bot any more — a bot is identified by its name and
 * magic number, not by a hue, which is what gave the app three rival accents. */
const BOTS = [
  {
    id: "vanguard",
    name: "Vanguard v2.2",
    type: "PYTHON_BOT",
    symbol: "BTCUSDz",
    magic: 1001,
    description: "Binance CVD + Level-2 DOM + 5m SMC scalper (cvd_dom_scalper.py)",
  },
  {
    id: "vanguard-v21",
    name: "Vanguard v2.1",
    type: "PYTHON_BOT",
    symbol: "BTCUSDz",
    magic: 26112503,
    description: "Binance aggTrade order-flow momentum scalper (bot.py)",
  },
  {
    id: "mql5-cand80-gold",
    name: "GG CAND-80 v1.1",
    type: "PYTHON_BOT",
    symbol: "XAUUSD247z",
    magic: 998899,
    description: "H1 Donchian(12) + 1.5x volume spike + split micro-trail (live.py)",
  },
  {
    id: "gg-original",
    name: "GG CAND-80 v1.0",
    type: "PYTHON_BOT",
    symbol: "XAUUSD247z",
    magic: 998898,
    description: "Original H1 Donchian(12) + 1.5x volume spike + native trail (original_live.py)",
  },
];

export default function BotsPage() {
  const { telemetry, configs, toggleBotEnabled } = useLive();
  const [configTarget, setConfigTarget] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Bot Fleet"
        sub="Configure parameters, switch MT5 symbols, inspect per-bot execution"
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {BOTS.map((meta) => {
          const bot = telemetry[meta.id];
          const wins = bot?.stats?.wins ?? 0;
          const losses = bot?.stats?.losses ?? 0;
          const total = wins + losses;
          const winRate = total > 0 ? (wins / total) * 100 : 0;
          // Pause state comes from the CONFIG we command, not from telemetry we hope to receive.
          // This used to read `bot.status`, which only becomes PAUSED after the bot picks the config up
          // (15s poll) and reports back -- and never at all if the bot has no Supabase credentials.
          // That is why the button looked permanently stuck. `status` below still shows what the bot does.
          const enabled = (configs[meta.id]?.config_json as { enabled?: boolean } | undefined)?.enabled;
          const isPaused = enabled === false || bot?.status === "PAUSED";
          const net = bot?.stats?.net_pnl ?? 0;
          const status = bot?.status ?? "OFFLINE";

          return (
            <section key={meta.id} className="card flex flex-col gap-4 p-4">
              <div className="flex items-start gap-3">
                <WinRateArc winRate={winRate} size={46} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-fg">{meta.name}</h2>
                    <Badge>MAGIC {meta.magic}</Badge>
                  </div>
                  <div className="num mt-1 text-2xs text-label">
                    {bot?.symbol || meta.symbol} · {meta.type}
                  </div>
                </div>
                <Badge
                  tone={isPaused ? "warn" : status === "OFFLINE" ? "neutral" : "buy"}
                  className="ml-auto shrink-0"
                >
                  {status}
                </Badge>
              </div>

              <p className="text-xs leading-snug text-label">{meta.description}</p>

              <div className="grid grid-cols-3 gap-2">
                <Tile k="W / L" v={`${wins}W / ${losses}L`} />
                <Tile k="Profit factor" v={(bot?.stats?.profit_factor ?? 0).toFixed(2)} />
                <Tile k="Net P&L" v={money(net)} cls={pnlClass(net)} />
              </div>

              <div className="mt-auto flex items-center gap-2 border-t border-line pt-3">
                <button
                  onClick={() => toggleBotEnabled(meta.id)}
                  className="btn"
                  title={isPaused ? `Start ${meta.name}` : `Pause ${meta.name}`}
                >
                  {!isPaused ? (
                    <Square size={13} strokeWidth={1.5} />
                  ) : (
                    <Play size={13} strokeWidth={1.5} />
                  )}
                  <span>{!isPaused ? "Pause" : "Start"}</span>
                </button>
                <button onClick={() => setConfigTarget(meta.id)} className="btn">
                  <Settings size={13} strokeWidth={1.5} />
                  <span>Config</span>
                </button>
                <Link href={`/bots/${meta.id}`} className="chip ml-auto">
                  <span>Trades</span>
                  <ArrowRight size={12} strokeWidth={1.5} />
                </Link>
              </div>
            </section>
          );
        })}
      </div>

      {configTarget && (
        <ConfigModal
          botId={configTarget}
          codeName={BOTS.find((b) => b.id === configTarget)?.name ?? configTarget}
          open={Boolean(configTarget)}
          onClose={() => setConfigTarget(null)}
        />
      )}
    </div>
  );
}
