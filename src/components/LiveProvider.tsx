"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import type {
  AccountInfo,
  BotTelemetry,
  BotTrade,
  BotConfigRecord,
  BotNote,
  OpenPositionTelemetry,
} from "@/lib/types";

interface Mt5Deal {
  ticket: number;
  position_id: number;
  symbol: string;
  magic: number;
  entry: number;
  type: number;
  volume: number;
  price: number;
  profit: number;
  commission: number;
  swap: number;
  fee: number;
  time: number;
  comment: string;
}

interface LiveContextType {
  account: AccountInfo;
  telemetry: Record<string, BotTelemetry>;
  configs: Record<string, BotConfigRecord>;
  trades: BotTrade[];
  notes: BotNote[];
  quotes: Record<string, { bid: number; ask: number; spread: number } | null>;
  connected: boolean;
  localMt5Connected: boolean;
  schemaMissing: boolean;
  refreshAll: () => Promise<void>;
  updateConfig: (botId: string, newConfig: Record<string, unknown>) => Promise<boolean>;
  toggleBotEnabled: (botId: string) => Promise<void>;
  addNote: (
    title: string,
    content: string,
    botId?: string,
    category?: BotNote["category"]
  ) => Promise<void>;
}

const LiveContext = createContext<LiveContextType | null>(null);

const EMPTY_STATS = {
  total: 0,
  wins: 0,
  losses: 0,
  win_rate: 0,
  profit_factor: 0,
  gross: 0,
  comm: 0,
  net_pnl: 0,
  best: 0,
  worst: 0,
  daily_entries: 0,
  daily_net: 0,
};

function computeTradesStats(list: BotTrade[]) {
  if (list.length === 0) return { ...EMPTY_STATS };
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let totalGross = 0;
  let totalComm = 0;
  let netTotal = 0;
  let best = list[0].net_pnl;
  let worst = list[0].net_pnl;
  const todayStr = new Date().toISOString().slice(0, 10);
  let dailyNet = 0;
  let dailyEntries = 0;

  for (const t of list) {
    netTotal += t.net_pnl;
    totalGross += t.gross ?? t.net_pnl;
    totalComm += t.comm ?? 0;
    if (t.net_pnl > 0) {
      wins++;
      grossWin += t.net_pnl;
    } else if (t.net_pnl < 0) {
      losses++;
      grossLoss += Math.abs(t.net_pnl);
    }
    if (t.net_pnl > best) best = t.net_pnl;
    if (t.net_pnl < worst) worst = t.net_pnl;
    if (t.closed_at.startsWith(todayStr)) {
      dailyNet += t.net_pnl;
      dailyEntries++;
    }
  }

  return {
    total: list.length,
    wins,
    losses,
    win_rate: list.length > 0 ? (wins / list.length) * 100 : 0,
    profit_factor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99.9 : 0,
    gross: Number(totalGross.toFixed(2)),
    comm: Number(totalComm.toFixed(2)),
    net_pnl: Number(netTotal.toFixed(2)),
    best: Number(best.toFixed(2)),
    worst: Number(worst.toFixed(2)),
    daily_entries: dailyEntries,
    daily_net: Number(dailyNet.toFixed(2)),
  };
}

function groupMt5Deals(deals: Mt5Deal[]): BotTrade[] {
  const groups = new Map<number, Mt5Deal[]>();
  for (const d of deals) {
    if (!groups.has(d.position_id)) groups.set(d.position_id, []);
    groups.get(d.position_id)!.push(d);
  }
  const trades: BotTrade[] = [];
  for (const [pid, legs] of groups.entries()) {
    const ins = legs.filter((l) => l.entry === 0);
    const outs = legs.filter((l) => l.entry === 1);
    if (ins.length === 0 || outs.length === 0) continue;
    const inDeal = ins[0];
    const outDeal = outs[outs.length - 1];
    const magic = inDeal.magic;
    let botId = "other";
    // Route each deal to its exact bot cohort by magic number
    if (magic === 1001) botId = "vanguard";
    else if (magic === 26112504 && inDeal.time >= 1795737600) botId = "vanguard";
    else if (magic === 26112503) botId = "vanguard-v21";
    else if (magic === 2002 || magic === 998899) botId = "mql5-cand80-gold";
    else if (magic === 998898) botId = "gg-original";
    else continue;

    const gross = legs.reduce((a, l) => a + l.profit, 0);
    const comm = legs.reduce((a, l) => a + l.commission + l.fee + l.swap, 0);
    const net = gross + comm;

    trades.push({
      ticket: pid,
      bot_id: botId,
      symbol: inDeal.symbol,
      side: inDeal.type === 0 ? "BUY" : "SELL",
      lots: inDeal.volume,
      entry_price: inDeal.price,
      exit_price: outDeal.price,
      gross: Number(gross.toFixed(2)),
      comm: Number(comm.toFixed(2)),
      net_pnl: Number(net.toFixed(2)),
      dur_sec: Math.max(0, outDeal.time - inDeal.time),
      opened_at: new Date(inDeal.time * 1000).toISOString(),
      closed_at: new Date(outDeal.time * 1000).toISOString(),
      exit_reason: outDeal.comment || "MT5 Broker Execution",
    });
  }
  trades.sort((a, b) => b.closed_at.localeCompare(a.closed_at));
  return trades;
}

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const [account, setAccount] = useState<AccountInfo>({
    login: 0,
    server: "",
    balance: 0,
    equity: 0,
    margin_free: 0,
    profit: 0,
  });
  const [telemetry, setTelemetry] = useState<Record<string, BotTelemetry>>({
    vanguard: {
      bot_id: "vanguard",
      bot_type: "PYTHON_BOT",
      status: "OFFLINE",
      symbol: "BTCUSDz",
      balance: 0,
      equity: 0,
      open_positions: [],
      last_signal: "Waiting for live telemetry...",
      error_log: "",
      stats: { ...EMPTY_STATS },
      updated_at: "",
    },
    "vanguard-v21": {
      bot_id: "vanguard-v21",
      bot_type: "PYTHON_BOT",
      status: "OFFLINE",
      symbol: "BTCUSDz",
      balance: 0,
      equity: 0,
      open_positions: [],
      last_signal: "Waiting for live telemetry...",
      error_log: "",
      stats: { ...EMPTY_STATS },
      updated_at: "",
    },
    "mql5-cand80-gold": {
      bot_id: "mql5-cand80-gold",
      bot_type: "PYTHON_BOT",
      status: "OFFLINE",
      symbol: "XAUUSD247z",
      balance: 0,
      equity: 0,
      open_positions: [],
      last_signal: "Waiting for live telemetry...",
      error_log: "",
      stats: { ...EMPTY_STATS },
      updated_at: "",
    },
    "gg-original": {
      bot_id: "gg-original",
      bot_type: "PYTHON_BOT",
      status: "OFFLINE",
      symbol: "XAUUSD247z",
      balance: 0,
      equity: 0,
      open_positions: [],
      last_signal: "Waiting for live telemetry...",
      error_log: "",
      stats: { ...EMPTY_STATS },
      updated_at: "",
    },
  });
  const [configs, setConfigs] = useState<Record<string, BotConfigRecord>>({});
  const [trades, setTrades] = useState<BotTrade[]>([]);
  const [notes, setNotes] = useState<BotNote[]>([]);
  const [quotes, setQuotes] = useState<Record<string, { bid: number; ask: number; spread: number } | null>>({});
  const [connected, setConnected] = useState(false);
  const [localMt5Connected, setLocalMt5Connected] = useState(false);
  const [schemaMissing, setSchemaMissing] = useState(false);

  const refreshAll = useCallback(async () => {
    let mergedTrades: BotTrade[] = [];
    let supaTelemetry: Record<string, BotTelemetry> = {};

    // 1. Fetch from Supabase if configured
    if (supabase) {
      try {
        const [tRes, trRes, cRes, nRes] = await Promise.all([
          supabase.from("bot_telemetry").select("*"),
          supabase.from("bot_trades").select("*").order("closed_at", { ascending: false }).limit(200),
          supabase.from("bot_configs").select("*"),
          supabase.from("bot_notes").select("*").order("created_at", { ascending: false }).limit(100),
        ]);

        if (tRes.status === 404 || trRes.status === 404) {
          setSchemaMissing(true);
        } else {
          setSchemaMissing(false);
          setConnected(true);
          if (tRes.data) {
            for (const row of tRes.data) {
              supaTelemetry[row.bot_id] = row as BotTelemetry;
            }
          }
          if (trRes.data) mergedTrades = trRes.data as BotTrade[];
          if (cRes.data) {
            const cmap: Record<string, BotConfigRecord> = {};
            for (const row of cRes.data) cmap[row.bot_id] = row as BotConfigRecord;
            setConfigs((prev) => ({ ...prev, ...cmap }));
          }
          if (nRes.data) setNotes(nRes.data as BotNote[]);
        }
      } catch {
        setConnected(false);
      }
    }

    // 2. Fetch from local MT5 Bridge (if running on localhost Windows) & local config files
    try {
      const [mt5Res, vanCfgRes, van21CfgRes, ggCfgRes, ggOrigCfgRes] = await Promise.all([
        fetch("/api/mt5/overview", { cache: "no-store" }),
        fetch("/api/configs/vanguard", { cache: "no-store" }),
        fetch("/api/configs/vanguard-v21", { cache: "no-store" }),
        fetch("/api/configs/mql5-cand80-gold", { cache: "no-store" }),
        fetch("/api/configs/gg-original", { cache: "no-store" }),
      ]);

      const cfgPairs: Array<[string, Response]> = [
        ["vanguard", vanCfgRes],
        ["vanguard-v21", van21CfgRes],
        ["mql5-cand80-gold", ggCfgRes],
        ["gg-original", ggOrigCfgRes],
      ];
      for (const [id, res] of cfgPairs) {
        if (res.ok) {
          const parsed = await res.json();
          setConfigs((prev) =>
            prev[id] ? prev : { ...prev, [id]: { bot_id: id, config_json: parsed, updated_at: "" } }
          );
        }
      }

      if (mt5Res.ok) {
        const mt5Data = await mt5Res.json();
        if (mt5Data.ok) {
          setLocalMt5Connected(true);
          if (mt5Data.account) setAccount(mt5Data.account);
          if (mt5Data.quotes) setQuotes(mt5Data.quotes);

          const mt5Trades = groupMt5Deals(mt5Data.deals || []);
          if (mt5Trades.length > mergedTrades.length) {
            mergedTrades = mt5Trades;
          }

          const openPos: OpenPositionTelemetry[] = mt5Data.positions || [];
          const vanPos = openPos.filter((p) => p.magic === 1001 || p.magic === 26112504);
          const van21Pos = openPos.filter((p) => p.magic === 26112503);
          const ggPos = openPos.filter((p) => p.magic === 2002 || p.magic === 998899);
          const ggOrigPos = openPos.filter((p) => p.magic === 998898);

          const vanTrades = mergedTrades.filter((t) => t.bot_id === "vanguard");
          const van21Trades = mergedTrades.filter((t) => t.bot_id === "vanguard-v21");
          const ggTrades = mergedTrades.filter((t) => t.bot_id === "mql5-cand80-gold");
          const ggOrigTrades = mergedTrades.filter((t) => t.bot_id === "gg-original");

          setTelemetry((prev) => ({
            vanguard: {
              ...prev.vanguard,
              ...(supaTelemetry["vanguard"] || {}),
              balance: mt5Data.account.balance,
              equity: mt5Data.account.equity,
              open_positions: supaTelemetry["vanguard"]?.open_positions?.length
                ? supaTelemetry["vanguard"].open_positions
                : vanPos,
              stats: computeTradesStats(vanTrades),
            },
            "vanguard-v21": {
              ...prev["vanguard-v21"],
              ...(supaTelemetry["vanguard-v21"] || {}),
              balance: mt5Data.account.balance,
              equity: mt5Data.account.equity,
              open_positions: supaTelemetry["vanguard-v21"]?.open_positions?.length
                ? supaTelemetry["vanguard-v21"].open_positions
                : van21Pos,
              stats: computeTradesStats(van21Trades),
            },
            "mql5-cand80-gold": {
              ...prev["mql5-cand80-gold"],
              ...(supaTelemetry["mql5-cand80-gold"] || {}),
              balance: mt5Data.account.balance,
              equity: mt5Data.account.equity,
              open_positions: supaTelemetry["mql5-cand80-gold"]?.open_positions?.length
                ? supaTelemetry["mql5-cand80-gold"].open_positions
                : ggPos,
              stats: computeTradesStats(ggTrades),
            },
            "gg-original": {
              ...prev["gg-original"],
              ...(supaTelemetry["gg-original"] || {}),
              balance: mt5Data.account.balance,
              equity: mt5Data.account.equity,
              open_positions: supaTelemetry["gg-original"]?.open_positions?.length
                ? supaTelemetry["gg-original"].open_positions
                : ggOrigPos,
              stats: computeTradesStats(ggOrigTrades),
            },
          }));
          setTrades(mergedTrades);
          return;
        }
      }
    } catch {
      // Local MT5 not available (e.g. Vercel cloud)
    }

    // Fallback: purely Supabase state (e.g., on Vercel)
    if (Object.keys(supaTelemetry).length > 0) {
      const first = Object.values(supaTelemetry)[0];
      setAccount((prev) => ({
        ...prev,
        balance: first.balance ?? prev.balance,
        equity: first.equity ?? prev.equity,
      }));
      const vanTrades = mergedTrades.filter((t) => t.bot_id === "vanguard");
      const van21Trades = mergedTrades.filter((t) => t.bot_id === "vanguard-v21");
      const ggTrades = mergedTrades.filter((t) => t.bot_id === "mql5-cand80-gold");
      const ggOrigTrades = mergedTrades.filter((t) => t.bot_id === "gg-original");
      setTelemetry((prev) => ({
        vanguard: {
          ...prev.vanguard,
          ...(supaTelemetry["vanguard"] || {}),
          stats: { ...computeTradesStats(vanTrades), ...(supaTelemetry["vanguard"]?.stats || {}) },
        },
        "vanguard-v21": {
          ...prev["vanguard-v21"],
          ...(supaTelemetry["vanguard-v21"] || {}),
          stats: { ...computeTradesStats(van21Trades), ...(supaTelemetry["vanguard-v21"]?.stats || {}) },
        },
        "mql5-cand80-gold": {
          ...prev["mql5-cand80-gold"],
          ...(supaTelemetry["mql5-cand80-gold"] || {}),
          stats: { ...computeTradesStats(ggTrades), ...(supaTelemetry["mql5-cand80-gold"]?.stats || {}) },
        },
        "gg-original": {
          ...prev["gg-original"],
          ...(supaTelemetry["gg-original"] || {}),
          stats: { ...computeTradesStats(ggOrigTrades), ...(supaTelemetry["gg-original"]?.stats || {}) },
        },
      }));
    }
    setTrades(mergedTrades);
  }, []);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 10000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const updateConfig = async (botId: string, newConfig: Record<string, unknown>): Promise<boolean> => {
    const now = new Date().toISOString();
    setConfigs((prev) => ({
      ...prev,
      [botId]: { bot_id: botId, config_json: newConfig, updated_at: now },
    }));

    // Save locally to JSON config if on localhost
    try {
      await fetch(`/api/configs/${botId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newConfig),
      });
    } catch {
      // ignore on Vercel
    }

    // Save to Supabase if configured & schema exists
    if (supabase && !schemaMissing) {
      const { error } = await supabase
        .from("bot_configs")
        .upsert({ bot_id: botId, config_json: newConfig, updated_at: now });
      if (error) return false;
    }
    return true;
  };

  const toggleBotEnabled = async (botId: string) => {
    const cur = configs[botId]?.config_json ?? {};
    const nextEnabled = !(cur.enabled ?? true);
    await updateConfig(botId, { ...cur, enabled: nextEnabled });
    await refreshAll();
  };

  const addNote = async (
    title: string,
    content: string,
    botId: string = "system",
    category: BotNote["category"] = "NOTE"
  ) => {
    const now = new Date().toISOString();
    if (supabase && !schemaMissing) {
      const { data } = await supabase
        .from("bot_notes")
        .insert({ bot_id: botId, category, title, content, created_at: now })
        .select()
        .single();
      if (data) setNotes((prev) => [data as BotNote, ...prev]);
    } else {
      setNotes((prev) => [
        { id: Date.now(), bot_id: botId, category, title, content, created_at: now },
        ...prev,
      ]);
    }
  };

  return (
    <LiveContext.Provider
      value={{
        account,
        telemetry,
        configs,
        trades,
        notes,
        quotes,
        connected,
        localMt5Connected,
        schemaMissing,
        refreshAll,
        updateConfig,
        toggleBotEnabled,
        addNote,
      }}
    >
      {children}
    </LiveContext.Provider>
  );
}

export function useLive() {
  const ctx = useContext(LiveContext);
  if (!ctx) throw new Error("useLive must be used within LiveProvider");
  return ctx;
}
