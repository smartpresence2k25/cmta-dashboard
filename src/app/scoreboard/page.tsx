"use client";

import React from "react";
import Link from "next/link";
import { useLive } from "@/components/LiveProvider";
import { Empty, Meter, PageHeader, Panel, money, pnlClass } from "@/components/ui";

/** Vanguard shipped v2.2 on 2026-11-28 (earlier trail floors were the binding constraint). */
const META: Record<string, { name: string; version: string }> = {
  vanguard: { name: "Vanguard v2.2", version: "Vanguard_v2.2" },
  "vanguard-v21": { name: "Vanguard v2.1", version: "Momentum_v1.1" },
  "mql5-cand80-gold": { name: "GG CAND-80 v1.1", version: "CAND80_v1.1" },
  "gg-original": { name: "GG CAND-80 v1.0", version: "CAND80_v1.0" },
};

export default function ScoreboardPage() {
  const { telemetry } = useLive();

  const ranked = Object.values(telemetry).sort(
    (a, b) => (b.stats?.net_pnl ?? 0) - (a.stats?.net_pnl ?? 0)
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Scoreboard" sub="30-day live performance ranking, net of commission" />

      <Panel bodyClass="p-0">
        {ranked.length === 0 ? (
          <Empty>No engine telemetry yet. Bots report once they are running.</Empty>
        ) : (
          ranked.map((bot, idx) => {
            const meta = META[bot.bot_id] ?? { name: bot.bot_id, version: "" };
            const st = bot.stats;
            const net = st?.net_pnl ?? 0;
            const wr = st?.win_rate ?? 0;

            return (
              <div
                key={bot.bot_id}
                className="flex flex-col gap-4 border-b border-line px-4 py-3 last:border-b-0 md:flex-row md:items-center"
              >
                <div className="flex min-w-[220px] items-center gap-3">
                  <span className="num w-6 text-sm font-semibold text-faint">#{idx + 1}</span>
                  <div className="min-w-0">
                    <Link
                      href={`/bots/${bot.bot_id}`}
                      className="text-sm font-semibold text-fg hover:text-white"
                    >
                      {meta.name}
                    </Link>
                    <div className="micro mt-0.5">
                      {meta.version} · {bot.symbol}
                    </div>
                  </div>
                </div>

                <div className="max-w-xs flex-1">
                  <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    <span className="micro">
                      {st?.wins ?? 0}W / {st?.losses ?? 0}L ({st?.total ?? 0} trades)
                    </span>
                    <span className="num text-2xs font-semibold text-fg">{wr.toFixed(1)}% WR</span>
                  </div>
                  <Meter pct={wr} tone={wr >= 50 ? "buy" : "sell"} />
                </div>

                <div className="flex items-center gap-6 md:ml-auto">
                  <div className="text-right">
                    <div className="micro uppercase tracking-wide">Profit factor</div>
                    <div className="num text-xs font-semibold text-fg">
                      {st?.profit_factor == null ? "—" : st.profit_factor.toFixed(2)}
                    </div>
                  </div>
                  <div className="min-w-[110px] text-right">
                    <div className="micro uppercase tracking-wide">Net P&amp;L</div>
                    <div className={`num text-md font-semibold ${pnlClass(net)}`}>{money(net)}</div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </Panel>
    </div>
  );
}
