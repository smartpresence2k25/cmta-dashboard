"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { createChart, ColorType, CandlestickData, Time, ISeriesApi } from "lightweight-charts";
import { ChevronDown, Maximize2, Minimize2, AlertCircle } from "lucide-react";
import type { BotTrade } from "@/lib/types";

export const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
/** lightweight-charts cannot read CSS variables, so the tokens from app/globals.css are mirrored here.
 * Keep in sync with @theme --color-* if those ever change. */
const CHART = {
  bg: "#0f1112", // --color-surface
  text: "#8b8d90", // --color-label
  grid: "#1c1e1f", // --color-surface2
  border: "#26282b", // --color-line
  buy: "#26c281", // --color-buy
  sell: "#ef4d5f", // --color-sell
} as const;

const TF_SEC: Record<Timeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
};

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
  const containerRef = useRef<HTMLDivElement>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const tfMenuRef = useRef<HTMLDivElement>(null);

  const [tfOpen, setTfOpen] = useState(false);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [countdown, setCountdown] = useState("--:--");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (tfMenuRef.current && !tfMenuRef.current.contains(e.target as Node)) setTfOpen(false);
    };
    if (tfOpen) document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [tfOpen]);

  useEffect(() => {
    const tick = () => {
      const sec = TF_SEC[timeframe] || 300;
      const now = Math.floor(Date.now() / 1000);
      const rem = sec - (now % sec);
      const h = Math.floor(rem / 3600);
      const m = Math.floor((rem % 3600) / 60);
      const s = rem % 60;
      setCountdown(
        h > 0
          ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
          : `${m}:${String(s).padStart(2, "0")}`
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [timeframe]);

  const fetchCandles = useCallback(async () => {
    if (!seriesRef.current) return;
    setErrorMsg("");

    try {
      const mt5Res = await fetch(
        `/api/mt5/candles?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}`,
        { cache: "no-store" }
      );
      if (mt5Res.ok) {
        const json = await mt5Res.json();
        if (json.ok && Array.isArray(json.candles) && json.candles.length > 0) {
          const data: CandlestickData[] = json.candles.map(
            (c: { time: number; open: number; high: number; low: number; close: number }) => ({
              time: c.time as Time,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            })
          );
          seriesRef.current.setData(data);
          setLivePrice(json.quote?.bid ?? data[data.length - 1]?.close ?? null);
          return;
        }
        if (json.error && json.reason !== "non_windows_host") {
          setErrorMsg(json.error);
        }
      }

      if (symbol.toUpperCase().includes("BTC")) {
        const res = await fetch(
          `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${timeframe}&limit=250`
        );
        const raw = await res.json();
        if (Array.isArray(raw)) {
          const data: CandlestickData[] = raw.map(
            (k: [number, string, string, string, string]) => ({
              time: Math.floor(k[0] / 1000) as Time,
              open: parseFloat(k[1]),
              high: parseFloat(k[2]),
              low: parseFloat(k[3]),
              close: parseFloat(k[4]),
            })
          );
          seriesRef.current.setData(data);
          setLivePrice(data[data.length - 1]?.close ?? null);
          setErrorMsg("");
        }
      }
    } catch (e) {
      setErrorMsg(String(e));
    }
  }, [symbol, timeframe]);

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: CHART.bg },
        textColor: CHART.text,
        fontSize: 11,
        fontFamily: '"Cascadia Mono", Consolas, ui-monospace, monospace',
      },
      grid: {
        vertLines: { color: CHART.grid },
        horzLines: { color: CHART.grid },
      },
      crosshair: { mode: 0 },
      rightPriceScale: { borderColor: CHART.border },
      timeScale: { borderColor: CHART.border, timeVisible: true, secondsVisible: false },
      width: el.clientWidth,
      height: el.clientHeight || 360,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: CHART.buy,
      downColor: CHART.sell,
      borderVisible: false,
      wickUpColor: CHART.buy,
      wickDownColor: CHART.sell,
    });
    seriesRef.current = candleSeries;

    fetchCandles();
    const poll = setInterval(fetchCandles, 5000);

    const ro = new ResizeObserver(() => {
      if (el) chart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
    });
    ro.observe(el);

    return () => {
      clearInterval(poll);
      ro.disconnect();
      seriesRef.current = null;
      chart.remove();
    };
  }, [fetchCandles]);

  // Compact small trade markers (size: 0)
  useEffect(() => {
    if (!seriesRef.current) return;
    const matching = trades.filter((t) => t.symbol === symbol);
    const markers = matching
      .map((t) => ({
        time: Math.floor(new Date(t.closed_at).getTime() / 1000) as Time,
        position: (t.side === "BUY" ? "belowBar" : "aboveBar") as "belowBar" | "aboveBar",
        color: t.net_pnl >= 0 ? CHART.buy : CHART.sell,
        shape: (t.side === "BUY" ? "arrowUp" : "arrowDown") as "arrowUp" | "arrowDown",
        size: 0,
        text: `${t.side === "BUY" ? "B" : "S"} $${t.net_pnl.toFixed(0)}`,
      }))
      .sort((a, b) => Number(a.time) - Number(b.time));
    try {
      seriesRef.current.setMarkers(markers);
    } catch {
      // ignore out-of-range markers
    }
  }, [trades, symbol]);

  return (
    <div className="card flex h-full flex-col overflow-hidden">
      {/* Chart header: symbol, live price, bar countdown, timeframe. Segmented timeframes at width, a
       * dropdown below it, so the row never wraps or overlaps. */}
      <div className="flex items-center gap-3 border-b border-line px-3 py-2">
        <span className="mono text-xs font-semibold text-fg">{symbol}</span>
        {livePrice !== null && (
          <span className="num text-xs font-semibold text-fg">
            {livePrice.toLocaleString("en-US", { minimumFractionDigits: 2 })}
          </span>
        )}
        <span className="micro" title="Time until this bar closes">
          {countdown}
        </span>

        <div className="seg ml-auto hidden sm:flex" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              data-active={tf === timeframe}
              onClick={() => onTimeframeChange(tf)}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="relative ml-auto sm:hidden" ref={tfMenuRef}>
          <button
            type="button"
            onClick={() => setTfOpen((o) => !o)}
            className="chip"
            aria-expanded={tfOpen}
            aria-label="Timeframe"
          >
            <span>{timeframe}</span>
            <ChevronDown size={12} strokeWidth={1.5} />
          </button>

          {tfOpen && (
            <div className="card absolute right-0 top-8 z-40 w-20 p-1" role="menu">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onTimeframeChange(tf);
                    setTfOpen(false);
                  }}
                  className={`mono block w-full rounded-control px-2 py-1 text-left text-2xs ${
                    tf === timeframe
                      ? "bg-cell font-semibold text-fg"
                      : "text-label hover:bg-surface2 hover:text-fg"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          )}
        </div>

        {showExpandButton && onToggleFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="icon-btn"
            title={isFullscreen ? "Exit full screen" : "Full screen"}
            aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
          >
            {isFullscreen ? (
              <Minimize2 size={14} strokeWidth={1.5} />
            ) : (
              <Maximize2 size={14} strokeWidth={1.5} />
            )}
          </button>
        )}
      </div>

      {/* a feed failure is shown verbatim, never swallowed */}
      {errorMsg && (
        <div className="mono flex items-center gap-1.5 border-b border-sell/25 bg-sell/10 px-3 py-1.5 text-2xs text-sell">
          <AlertCircle size={12} strokeWidth={1.5} className="shrink-0" />
          <span className="truncate">{errorMsg}</span>
        </div>
      )}

      <div ref={containerRef} className={`w-full ${heightClass}`} />
    </div>
  );
}
