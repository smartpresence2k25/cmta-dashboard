"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Maximize2, Minimize2, AlertCircle, Check } from "lucide-react";
import type { BotTrade } from "@/lib/types";
import { ChartEngine, DARK, TF_SEC, type Candle, type ChartTrade, type HoverInfo, type TF } from "./chart/engine";

export const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h"] as const;
export type Timeframe = TF;

const LIVE_BARS = 1500;      // first load; the bridge default
const PAGE_BARS = 1500;      // one history page when the viewport reaches the left edge
const POLL_MS = 4000;

interface LiveChartCanvasProps {
  symbol: string;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  trades?: BotTrade[];
  heightClass?: string;
  showExpandButton?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

/** Small dropdown that closes on outside click. The bot list and the view settings both use it. */
function Dropdown({
  label, children, width = "w-56",
}: { label: React.ReactNode; children: React.ReactNode; width?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded border border-line bg-surface2 px-2.5 py-1 text-xs text-fg hover:border-line2"
      >
        {label}
        <ChevronDown size={12} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </button>
      {open && (
        <div
          className={`absolute right-0 z-30 mt-1 ${width} rounded-md border border-line bg-surface shadow-xl`}
          /* ~4 rows then scroll, with the scrollbar hidden but scrolling live. */
          /* ~4 rows, then scroll. Caleb: "shows maybe the first 4 and then you can scroll". */
          style={{ maxHeight: 132, overflowY: "auto", scrollbarWidth: "none" }}
        >
          <style>{`.cmta-dd::-webkit-scrollbar{display:none}`}</style>
          <div className="cmta-dd py-1">{children}</div>
        </div>
      )}
    </div>
  );
}

export function LiveChartCanvas({
  symbol,
  timeframe,
  onTimeframeChange,
  trades = [],
  heightClass = "h-[320px] sm:h-[460px]",
  showExpandButton = true,
  isFullscreen = false,
  onToggleFullscreen,
}: LiveChartCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<ChartEngine | null>(null);
  const loadingOlder = useRef(false);
  const oldestLoaded = useRef<number>(0);

  const [errorMsg, setErrorMsg] = useState("");
  const [countdown, setCountdown] = useState("--:--");
  const [legend, setLegend] = useState<Candle | null>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [botIds, setBotIds] = useState<string[]>([]);
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const [showSlTp, setShowSlTp] = useState(true);
  const [showWindow, setShowWindow] = useState(false);
  const [inView, setInView] = useState({ n: 0, net: 0 });

  const refreshDerived = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    setLegend(eng.legendBar());
    const v = eng.tradesInView();
    setInView({ n: v.length, net: v.reduce((s, t) => s + t.net, 0) });
  }, []);

  // ------------------------------------------------------------ engine boot
  useEffect(() => {
    if (!cvRef.current) return;
    const eng = new ChartEngine(cvRef.current);
    eng.theme = DARK;
    engineRef.current = eng;
    eng.onHover = setHover;
    eng.onViewChange = refreshDerived;
    eng.onSelect = () => refreshDerived();
    eng.onNeedHistory = (oldestTs: number) => {
      if (loadingOlder.current || oldestLoaded.current === oldestTs) return;
      loadingOlder.current = true;
      oldestLoaded.current = oldestTs;
      fetch(`/api/mt5/candles?symbol=${encodeURIComponent(symbol)}&tf=${eng.tf}&limit=${PAGE_BARS}&to=${oldestTs}`,
        { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => {
          if (j?.ok && Array.isArray(j.candles)) eng.prependCandles(j.candles as Candle[]);
        })
        .catch(() => { /* a failed page must not break the live chart */ })
        .finally(() => { loadingOlder.current = false; });
    };
    return () => { eng.destroy(); engineRef.current = null; };
    // symbol is read inside the closure; the loader below re-runs on symbol change anyway.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshDerived]);

  // --------------------------------------------------------------- candles
  const load = useCallback(async (full: boolean) => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.tf = timeframe;
    eng.symbol = symbol;
    try {
      const res = await fetch(
        `/api/mt5/candles?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}` +
          `&limit=${full ? LIVE_BARS : 3}`,
        { cache: "no-store" }
      );
      const j = await res.json();
      if (j?.ok && Array.isArray(j.candles) && j.candles.length) {
        if (full) {
          oldestLoaded.current = 0;
          eng.setCandles(j.candles as Candle[], false);
        } else {
          // Poll only touches the newest bars, so panning and zoom survive a refresh. The old
          // chart called setData() with the whole series every 5s, which is what made it lurch.
          for (const c of j.candles as Candle[]) eng.updateLast(c);
        }
        setErrorMsg("");
        refreshDerived();
        return;
      }
      setErrorMsg(j?.error || j?.reason || "no candles returned");
    } catch (e) {
      setErrorMsg(String(e));
    }
  }, [symbol, timeframe, refreshDerived]);

  useEffect(() => { void load(true); }, [load]);

  useEffect(() => {
    const id = setInterval(() => void load(false), POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  // ---------------------------------------------------------------- trades
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const mine = trades.filter((t) => t.symbol === symbol);
    const ids = Array.from(new Set(mine.map((t) => t.bot_id))).sort();
    setBotIds(ids);
    setVisible((prev) => {
      // Default to showing everything that has traded this symbol; keep the user's choice after.
      if (prev.size === 0 && ids.length) return new Set(ids);
      return prev;
    });
    eng.botOrder = ids;
    eng.setTrades(
      mine.map<ChartTrade>((t) => ({
        id: t.ticket,
        bot_id: t.bot_id,
        side: t.side,
        lots: t.lots,
        entry_price: t.entry_price,
        exit_price: t.exit_price,
        opened_at: Math.floor(new Date(t.opened_at).getTime() / 1000),
        closed_at: Math.floor(new Date(t.closed_at).getTime() / 1000),
        net: t.net_pnl,
        init_sl: t.init_sl ?? null,
        init_tp: t.init_tp ?? null,
      }))
    );
    refreshDerived();
  }, [trades, symbol, refreshDerived]);

  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.visibleBots = visible;
    eng.showSlTp = showSlTp;
    eng.showWindow = showWindow;
    eng.draw();
    refreshDerived();
  }, [visible, showSlTp, showWindow, refreshDerived]);

  // bar countdown
  useEffect(() => {
    const tick = () => {
      const sec = TF_SEC[timeframe];
      const left = sec - (Math.floor(Date.now() / 1000) % sec);
      setCountdown(`${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [timeframe]);

  const toggleBot = (id: string) =>
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const colorOf = (id: string) => engineRef.current?.botColor(id) ?? "#4da3ff";
  const up = legend ? legend.close >= legend.open : true;

  return (
    <div className="card flex h-full flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <span className="mono text-xs font-semibold text-fg">{symbol}</span>
        {legend && (
          <span className={`mono text-xs ${up ? "text-buy" : "text-sell"}`}>
            {legend.close.toFixed(2)}
          </span>
        )}
        <span className="mono text-[10px] text-label">{countdown}</span>

        <div className="ml-auto flex items-center gap-2">
          {/* timeframes stay as buttons: five short labels, always worth one click */}
          <div className="flex gap-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                onClick={() => onTimeframeChange(tf)}
                className={`rounded px-2 py-1 text-[11px] ${
                  tf === timeframe ? "bg-fg text-surface" : "bg-surface2 text-label hover:text-fg"
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <Dropdown
            label={
              <span className="flex items-center gap-1.5">
                <span className="text-label">Bots</span>
                <span className="mono">{visible.size}/{botIds.length}</span>
              </span>
            }
          >
            {botIds.length === 0 && (
              <div className="px-3 py-2 text-[11px] text-label">No trades on {symbol} yet.</div>
            )}
            {botIds.map((id) => {
              const on = visible.has(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleBot(id)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-surface2"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(id) }} />
                  <span className={on ? "text-fg" : "text-label"}>{id}</span>
                  {on && <Check size={12} className="ml-auto text-buy" />}
                </button>
              );
            })}
          </Dropdown>

          <Dropdown label={<span className="text-label">View</span>} width="w-48">
            <button onClick={() => engineRef.current?.fit()}
              className="block w-full px-3 py-1.5 text-left text-[11px] text-fg hover:bg-surface2">
              Fit price to view
            </button>
            <button onClick={() => engineRef.current?.toEnd()}
              className="block w-full px-3 py-1.5 text-left text-[11px] text-fg hover:bg-surface2">
              Jump to latest
            </button>
            <button onClick={() => setShowSlTp((v) => !v)}
              className="flex w-full items-center px-3 py-1.5 text-left text-[11px] text-fg hover:bg-surface2">
              SL / TP of selected
              {showSlTp && <Check size={12} className="ml-auto text-buy" />}
            </button>
            <button onClick={() => setShowWindow((v) => !v)}
              className="flex w-full items-center px-3 py-1.5 text-left text-[11px] text-fg hover:bg-surface2">
              Shade every trade
              {showWindow && <Check size={12} className="ml-auto text-buy" />}
            </button>
          </Dropdown>

          {showExpandButton && onToggleFullscreen && (
            <button onClick={onToggleFullscreen}
              className="rounded border border-line bg-surface2 p-1 text-label hover:text-fg">
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
        </div>
      </div>

      <div ref={hostRef} className={`relative flex-1 ${isFullscreen ? "" : heightClass}`}>
        <canvas
          ref={cvRef}
          className="absolute inset-0 block h-full w-full"
          /* without this the browser scrolls the page instead of giving us the gesture */
          style={{ touchAction: "none" }}
        />

        {legend && (
          <div className="mono pointer-events-none absolute left-3 top-2 z-10 text-[10px] text-label">
            O {legend.open.toFixed(2)}  H {legend.high.toFixed(2)}  L {legend.low.toFixed(2)}{" "}
            <span className={up ? "text-buy" : "text-sell"}>C {legend.close.toFixed(2)}</span>
          </div>
        )}
        <div className="mono pointer-events-none absolute right-[84px] top-2 z-10 text-right text-[10px] text-label">
          {inView.n} trade{inView.n === 1 ? "" : "s"} in view{" "}
          <span className={inView.net >= 0 ? "text-buy" : "text-sell"}>
            {inView.net >= 0 ? "+" : ""}{inView.net.toFixed(2)}
          </span>
        </div>

        {hover && (
          <div
            className="mono pointer-events-none absolute z-20 rounded-md border border-line bg-surface/95 px-2.5 py-2 text-[10px] leading-relaxed shadow-xl"
            style={{ left: Math.min(hover.x + 14, 520), top: hover.y + 14, whiteSpace: "pre" }}
          >
            <span style={{ color: colorOf(hover.trade.bot_id) }}>{hover.trade.bot_id}</span>
            {`  #${hover.trade.id}\n`}
            {`${hover.trade.side} ${hover.trade.lots} @ ${hover.trade.entry_price.toFixed(2)} -> ${hover.trade.exit_price.toFixed(2)}\n`}
            <span className={hover.trade.net >= 0 ? "text-buy" : "text-sell"}>
              net {hover.trade.net.toFixed(2)}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="absolute bottom-2 left-3 z-10 flex items-center gap-1.5 text-[10px] text-sell">
            <AlertCircle size={11} /> {errorMsg}
          </div>
        )}
      </div>
    </div>
  );
}
