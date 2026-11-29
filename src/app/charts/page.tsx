"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Home, ChevronDown, ChevronUp, Search } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { LiveChartCanvas, type Timeframe } from "@/components/LiveChartCanvas";
import { TradeForensicDrawer } from "@/components/TradeForensicDrawer";
import { Badge, Empty, money, plain, pnlClass } from "@/components/ui";
import type { BotTrade } from "@/lib/types";

const PRESETS = ["BTCUSDz", "XAUUSD247z", "XAUUSDz", "EURUSDz"];

function ChartsContent() {
  const searchParams = useSearchParams();
  const { account, telemetry, trades } = useLive();

  const [symbol, setSymbol] = useState(searchParams.get("symbol") || "BTCUSDz");
  const [timeframe, setTimeframe] = useState<Timeframe>(
    (searchParams.get("tf") as Timeframe) || "1m"
  );
  const [isFullscreen, setIsFullscreen] = useState(searchParams.get("fs") === "1");
  const [trayOpen, setTrayOpen] = useState(true);
  const [trayTab, setTrayTab] = useState<"positions" | "history">("positions");
  const [customSym, setCustomSym] = useState("");
  const [selectedTrade, setSelectedTrade] = useState<BotTrade | null>(null);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, []);

  const allPositions = Object.values(telemetry).flatMap((b) =>
    (b.open_positions || []).map((p) => ({ ...p, bot_id: b.bot_id }))
  );
  const ownOpenPnl = allPositions.reduce((s, p) => s + p.pnl, 0);

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (customSym.trim()) {
      setSymbol(customSym.trim());
      setCustomSym("");
    }
  };

  return (
    <div
      className={
        isFullscreen ? "fixed inset-0 z-50 flex flex-col gap-3 bg-void p-3" : "flex flex-col gap-3"
      }
    >
      {/* Symbol bar. Presets are chips, so the active one reads the same way as every other active control. */}
      <div className="card flex flex-wrap items-center gap-2 px-3 py-2">
        <Link href="/" className="chip">
          <Home size={12} strokeWidth={1.5} />
          <span className="hidden sm:inline">Home</span>
        </Link>

        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((s) => (
            <button key={s} onClick={() => setSymbol(s)} className="chip" data-active={symbol === s}>
              {s}
            </button>
          ))}
        </div>

        <form onSubmit={handleCustomSubmit} className="hidden items-center gap-1.5 sm:flex">
          <input
            type="text"
            placeholder="Custom MT5 symbol"
            value={customSym}
            onChange={(e) => setCustomSym(e.target.value)}
            className="field num w-36"
            aria-label="Custom MT5 symbol"
          />
          <button type="submit" className="icon-btn" aria-label="Load symbol" title="Load symbol">
            <Search size={14} strokeWidth={1.5} />
          </button>
        </form>

        <span className="micro ml-auto">
          Demo · <span className="num font-semibold text-fg">{plain(account.equity, 0)}</span>
        </span>
      </div>

      <div className={isFullscreen ? "min-h-0 flex-1" : ""}>
        <LiveChartCanvas
          symbol={symbol}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          trades={trades}
          heightClass={
            isFullscreen
              ? trayOpen
                ? "h-[calc(100vh-240px)]"
                : "h-[calc(100vh-120px)]"
              : "h-[360px] sm:h-[460px]"
          }
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => setIsFullscreen((f) => !f)}
        />
      </div>

      {/* Bottom tray: positions and closed history, collapsible (v2's bottom dock). */}
      <div className="card flex flex-col overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-3 py-1.5">
          <div className="seg" role="tablist" aria-label="Tray">
            <button
              role="tab"
              aria-selected={trayTab === "positions"}
              data-active={trayTab === "positions"}
              onClick={() => {
                setTrayTab("positions");
                setTrayOpen(true);
              }}
            >
              Positions ({allPositions.length})
            </button>
            <button
              role="tab"
              aria-selected={trayTab === "history"}
              data-active={trayTab === "history"}
              onClick={() => {
                setTrayTab("history");
                setTrayOpen(true);
              }}
            >
              History ({trades.length})
            </button>
          </div>

          <span className="micro hidden sm:inline">
            Own open P&amp;L{" "}
            <span className={`num ${pnlClass(ownOpenPnl)}`}>{money(ownOpenPnl)}</span>
          </span>

          <button
            onClick={() => setTrayOpen((o) => !o)}
            className="icon-btn ml-auto"
            aria-expanded={trayOpen}
            aria-label={trayOpen ? "Collapse tray" : "Expand tray"}
            title={trayOpen ? "Collapse" : "Expand"}
          >
            {trayOpen ? (
              <ChevronDown size={14} strokeWidth={1.5} />
            ) : (
              <ChevronUp size={14} strokeWidth={1.5} />
            )}
          </button>
        </div>

        {trayOpen && (
          <div className="scrollbar-hide max-h-40 overflow-y-auto p-2">
            {trayTab === "positions" ? (
              allPositions.length === 0 ? (
                <Empty>No open positions.</Empty>
              ) : (
                <div className="flex flex-col gap-1">
                  {allPositions.map((p) => (
                    <div
                      key={p.ticket}
                      className="inset flex items-center gap-3 px-2.5 py-1.5 text-2xs"
                    >
                      <span className="num text-fg">{p.symbol}</span>
                      <Badge tone={p.side === "BUY" ? "buy" : "sell"}>{p.side}</Badge>
                      <span className="num text-label">{p.lots} lot</span>
                      <span className="num ml-auto text-label">@{p.entry_price}</span>
                      <span className={`num w-20 text-right font-semibold ${pnlClass(p.pnl)}`}>
                        {money(p.pnl)}
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : trades.length === 0 ? (
              <Empty>No closed trades recorded.</Empty>
            ) : (
              <div className="flex flex-col gap-1">
                {trades.slice(0, 20).map((t) => (
                  <button
                    key={t.ticket}
                    onClick={() => setSelectedTrade(t)}
                    className="inset flex cursor-pointer items-center gap-3 px-2.5 py-1.5 text-2xs transition-colors hover:border-line-strong"
                  >
                    <span className="num text-fg">{t.symbol}</span>
                    <Badge tone={t.side === "BUY" ? "buy" : "sell"}>{t.side}</Badge>
                    <span className="num text-label">{t.lots} lot</span>
                    <span className="num ml-auto hidden text-label sm:inline">
                      {plain(t.entry_price)} → {plain(t.exit_price)}
                    </span>
                    <span className={`num w-20 text-right font-semibold ${pnlClass(t.net_pnl)}`}>
                      {money(t.net_pnl)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <TradeForensicDrawer trade={selectedTrade} onClose={() => setSelectedTrade(null)} />
    </div>
  );
}

export default function ChartsPage() {
  return (
    <Suspense fallback={<div className="micro p-4">Loading chart…</div>}>
      <ChartsContent />
    </Suspense>
  );
}
