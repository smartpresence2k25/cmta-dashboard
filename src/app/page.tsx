"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Bot, ArrowUpRight, Settings } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { LiveChartCanvas, type Timeframe } from "@/components/LiveChartCanvas";
import { ConfigModal } from "@/components/ConfigModal";
import { Meter, Panel, Stat, StatusDot, money, plain, pnlClass } from "@/components/ui";

export default function HomePage() {
  const router = useRouter();
  const { account, telemetry, trades, quotes, localMt5Connected, connected } = useLive();

  const [chartSymbol, setChartSymbol] = useState("BTCUSDz");
  const [timeframe, setTimeframe] = useState<Timeframe>("1m");
  const [nyClock, setNyClock] = useState("--:--:--");
  const [dateStr, setDateStr] = useState("");
  const [greeting, setGreeting] = useState("Good afternoon");
  const [sessionLabel, setSessionLabel] = useState("New York");
  const [configTarget, setConfigTarget] = useState<string | null>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setNyClock(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(now)
      );

      setDateStr(
        now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })
      );

      const hr = now.getHours();
      setGreeting(hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening");

      const day = now.getUTCDay();
      const utcH = now.getUTCHours();
      if (day === 0 || day === 6) setSessionLabel("Weekend · BTC only");
      else if (utcH >= 13 && utcH < 21) setSessionLabel("New York open");
      else if (utcH >= 7 && utcH < 16) setSessionLabel("London session");
      else setSessionLabel("Asia session");
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, []);

  const botsList = Object.values(telemetry);
  const todayTrades = botsList.reduce((acc, b) => acc + (b.stats?.daily_entries ?? 0), 0);
  const todayNet = botsList.reduce((acc, b) => acc + (b.stats?.daily_net ?? 0), 0);
  const todayWins = trades.filter(
    (t) => t.closed_at.startsWith(new Date().toISOString().slice(0, 10)) && t.net_pnl > 0
  ).length;
  const openPosCount = botsList.reduce((acc, b) => acc + (b.open_positions?.length ?? 0), 0);
  const floatingPnl = botsList.reduce(
    (acc, b) => acc + (b.open_positions || []).reduce((s, p) => s + p.pnl, 0),
    0
  );
  const runningCount = botsList.filter((b) => b.status !== "PAUSED" && b.status !== "OFFLINE").length;

  const altSymbol = chartSymbol === "BTCUSDz" ? "XAUUSD247z" : "BTCUSDz";
  const altQuote = quotes[altSymbol];
  const feed = localMt5Connected ? "MT5" : connected ? "Cloud" : "Offline";

  return (
    <div className="flex flex-col gap-4">
      {/* Telemetry strip: the account at a glance. Mono tabular throughout so digits don't jump as prices tick. */}
      <header className="card flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center">
        <div className="min-w-0">
          <h1 className="text-sm font-semibold text-fg">{greeting}, Caleb</h1>
          <p className="micro mt-0.5">{dateStr}</p>
        </div>

        <div className="grid grid-cols-3 gap-x-5 gap-y-3 sm:grid-cols-4 lg:ml-auto lg:flex lg:flex-wrap lg:items-center lg:gap-6">
          <Stat k="Balance" v={plain(account.balance)} />
          <Stat k="Equity" v={plain(account.equity)} />
          <Stat k="Today" v={money(todayNet)} cls={pnlClass(todayNet)} />
          <Stat k="Floating" v={money(floatingPnl)} cls={pnlClass(floatingPnl)} />
          <Stat k="Positions" v={String(openPosCount)} />
          <div className="min-w-0">
            <div className="micro uppercase tracking-wide">Feed</div>
            <div className="num flex items-center gap-1.5 text-xs font-semibold text-fg">
              <StatusDot tone={localMt5Connected || connected ? "buy" : "warn"} />
              {feed}
            </div>
          </div>
          <Stat k="New York" v={nyClock} />
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_280px]">
        <LiveChartCanvas
          symbol={chartSymbol}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          trades={trades}
          heightClass="h-[300px] sm:h-[430px] lg:h-[510px]"
          onToggleFullscreen={() => router.push(`/charts?symbol=${chartSymbol}&tf=${timeframe}&fs=1`)}
        />

        {/* Side column: every card the same surface and hairline. The two solid-fill colour blocks are gone —
         * they were the loudest thing on the page and they sat behind numbers. */}
        <div className="grid grid-cols-1 gap-3 content-start sm:grid-cols-2 lg:grid-cols-1">
          <Panel
            title="Watching"
            right={
              <Link href="/charts" className="chip h-6">
                Terminal
              </Link>
            }
            bodyClass="px-4 py-3"
            className="sm:col-span-2 lg:col-span-1"
          >
            <p className="text-xs leading-snug text-label">
              <span className="num font-semibold text-fg">{chartSymbol}</span> and{" "}
              <span className="num font-semibold text-fg">{altSymbol}</span>. Spread guard at{" "}
              <span className="num text-fg">60 pts</span>.
            </p>
          </Panel>

          <Panel title="Session" bodyClass="px-4 py-3">
            <div className="micro">New York {nyClock.slice(0, 5)}</div>
            <div className="mono mt-2 rounded-control border border-line bg-void px-2 py-1.5 text-center text-2xs font-semibold tracking-[0.14em] text-fg">
              {sessionLabel}
            </div>
          </Panel>

          <Panel title="Account" bodyClass="px-4 py-3">
            <div className="micro uppercase tracking-wide">Balance · Exness demo</div>
            <div className="num mt-1 text-lg font-semibold text-fg">{plain(account.balance)}</div>
            <div className="micro mt-1">
              Equity {plain(account.equity, 0)} · today{" "}
              <span className={`num ${pnlClass(todayNet)}`}>{money(todayNet)}</span>
            </div>
          </Panel>

          <Panel
            title={`${runningCount} ${runningCount === 1 ? "bot" : "bots"} running`}
            right={
              <button
                onClick={() => setConfigTarget("vanguard")}
                className="icon-btn"
                title="Configure bots"
                aria-label="Configure bots"
              >
                <Settings size={14} strokeWidth={1.5} />
              </button>
            }
            bodyClass="px-4 py-3"
          >
            <div className="flex items-center gap-2">
              <Bot size={16} strokeWidth={1.5} className="shrink-0 text-label" />
              <span className="micro">
                {todayTrades} {todayTrades === 1 ? "trade" : "trades"} · {todayWins} won
              </span>
            </div>
            <div className="mt-2.5">
              <Meter pct={Math.min(100, Math.max(8, runningCount * 25))} />
            </div>
            <div className={`num mt-2 text-xs font-semibold ${pnlClass(todayNet)}`}>
              {money(todayNet)} net today
            </div>
          </Panel>

          <Panel title={altSymbol} bodyClass="px-4 py-3">
            <div className="num text-md font-semibold text-fg">
              {altQuote ? plain(altQuote.bid) : "—"}
            </div>
            <button
              onClick={() => setChartSymbol(altSymbol)}
              className="btn mt-2.5 w-full"
              title={`Load ${altSymbol} on the chart`}
            >
              <ArrowUpRight size={14} strokeWidth={1.5} />
              <span>Chart it</span>
            </button>
          </Panel>
        </div>
      </div>

      {configTarget && (
        <ConfigModal
          botId={configTarget}
          codeName={
            ({
              vanguard: "Vanguard v2.2",
              "vanguard-v21": "Vanguard v2.1",
              "mql5-cand80-gold": "GG CAND-80 v1.1",
              "gg-original": "GG CAND-80 v1.0",
            } as Record<string, string>)[configTarget] ?? configTarget
          }
          open={Boolean(configTarget)}
          onClose={() => setConfigTarget(null)}
        />
      )}
    </div>
  );
}
