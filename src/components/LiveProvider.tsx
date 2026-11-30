"use client";

/**
 * Live state for the whole dashboard.
 *
 * 2026-11-29 REWRITE. The bot list used to be hardcoded here twice -- a magic-to-bot_id map and a
 * four-entry telemetry skeleton -- and in four other files besides. Adding a bot meant editing all of
 * them, and they had already drifted apart. Everything now comes from /api/bots, which reads
 * bots/registry.json, so a new entry there produces a card with no code change at all.
 *
 * Also fixed here:
 *  * `updateConfig` ignored the PUT response, so a write the server refused still reported "Saved".
 *    It returns the server's verdict now, and ConfigModal shows it.
 *  * `toggleBotEnabled` wrote `enabled` into a config blob that no bot read. It calls the real
 *    pause/resume route, and the button state comes from telemetry rather than from the command we
 *    just sent.
 */

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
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

export interface FleetBot {
  bot_id: string;
  name: string;
  version?: string;
  engine: "python" | "mql5";
  magic: number;
  symbol: string;
  description?: string;
  config_editable?: boolean;
  config_note?: string | null;
  expect_low_win_rate?: boolean;
  notes?: string;
  status?: string;
  enabled?: boolean;
  open_positions?: OpenPositionTelemetry[];
  balance?: number;
  equity?: number;
}

export interface SaveResult {
  ok: boolean;
  error?: string;
}

interface LiveContextType {
  account: AccountInfo;
  bots: FleetBot[];
  fleetSource: string;
  fleetNote: string;
  telemetry: Record<string, BotTelemetry>;
  configs: Record<string, BotConfigRecord>;
  trades: BotTrade[];
  notes: BotNote[];
  quotes: Record<string, { bid: number; ask: number; spread: number } | null>;
  connected: boolean;
  localMt5Connected: boolean;
  schemaMissing: boolean;
  refreshAll: () => Promise<void>;
  updateConfig: (botId: string, newConfig: Record<string, unknown>) => Promise<SaveResult>;
  toggleBotEnabled: (botId: string) => Promise<SaveResult>;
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
  profit_factor: null,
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
    // null, not 99.9. With no losing trade yet there is no profit factor to report, and the old
    // sentinel rendered as "99.90" beside a one-trade sample as though it were a measurement.
    profit_factor: grossLoss > 0 ? grossWin / grossLoss : null,
    gross: Number(totalGross.toFixed(2)),
    comm: Number(totalComm.toFixed(2)),
    net_pnl: Number(netTotal.toFixed(2)),
    best: Number(best.toFixed(2)),
    worst: Number(worst.toFixed(2)),
    daily_entries: dailyEntries,
    daily_net: Number(dailyNet.toFixed(2)),
  };
}

/**
 * Pair MT5 deals into trades and attribute each to a bot BY MAGIC, using the registry rather than a
 * hardcoded map. Legs are paired on position_id, so entry price, exit price and duration are all
 * real -- unlike the Supabase rows, where entry_price and opened_at were both copied from the exit.
 */
function groupMt5Deals(deals: Mt5Deal[], magicToBot: Map<number, string>): BotTrade[] {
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
    const botId = magicToBot.get(inDeal.magic);
    if (!botId) continue;

    const gross = legs.reduce((a, l) => a + l.profit, 0);
    const comm = legs.reduce((a, l) => a + l.commission + l.fee + l.swap, 0);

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
      net_pnl: Number((gross + comm).toFixed(2)),
      dur_sec: Math.max(0, outDeal.time - inDeal.time),
      opened_at: new Date(inDeal.time * 1000).toISOString(),
      closed_at: new Date(outDeal.time * 1000).toISOString(),
      exit_reason: outDeal.comment || "MT5 broker execution",
    });
  }
  trades.sort((a, b) => b.closed_at.localeCompare(a.closed_at));
  return trades;
}

function skeletonFor(b: FleetBot): BotTelemetry {
  return {
    bot_id: b.bot_id,
    bot_type: b.engine === "mql5" ? "MQL5_EA" : "PYTHON_BOT",
    status: (b.status as BotTelemetry["status"]) ?? "OFFLINE",
    symbol: b.symbol,
    balance: b.balance ?? 0,
    equity: b.equity ?? 0,
    open_positions: b.open_positions ?? [],
    last_signal: "",
    error_log: "",
    stats: { ...EMPTY_STATS },
    updated_at: "",
  };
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
  const [bots, setBots] = useState<FleetBot[]>([]);
  const [fleetSource, setFleetSource] = useState("");
  const [fleetNote, setFleetNote] = useState("");
  const [telemetry, setTelemetry] = useState<Record<string, BotTelemetry>>({});
  const [configs, setConfigs] = useState<Record<string, BotConfigRecord>>({});
  const [trades, setTrades] = useState<BotTrade[]>([]);
  const [notes, setNotes] = useState<BotNote[]>([]);
  const [quotes, setQuotes] = useState<Record<string, { bid: number; ask: number; spread: number } | null>>({});
  const [connected, setConnected] = useState(false);
  const [localMt5Connected, setLocalMt5Connected] = useState(false);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const botsRef = useRef<FleetBot[]>([]);

  const refreshAll = useCallback(async () => {
    // ---------------------------------------------------------------- 1. the fleet
    let fleet: FleetBot[] = [];
    try {
      const res = await fetch("/api/bots", { cache: "no-store" });
      const data = await res.json();
      if (Array.isArray(data?.bots)) {
        fleet = data.bots as FleetBot[];
        setBots(fleet);
        botsRef.current = fleet;
      }
      setFleetSource(String(data?.source ?? ""));
      setFleetNote(String(data?.note ?? data?.error ?? ""));
    } catch (e) {
      setFleetNote(`Could not load the bot registry: ${String(e)}`);
    }
    if (fleet.length === 0) fleet = botsRef.current;
    const magicToBot = new Map<number, string>(fleet.map((b) => [b.magic, b.bot_id]));

    // ---------------------------------------------------------------- 2. Supabase archive
    let mergedTrades: BotTrade[] = [];
    const supaTelemetry: Record<string, BotTelemetry> = {};
    if (supabase) {
      try {
        const [tRes, trRes, nRes] = await Promise.all([
          supabase.from("bot_telemetry").select("*"),
          supabase.from("bot_trades").select("*").order("closed_at", { ascending: false }).limit(200),
          supabase.from("bot_notes").select("*").order("created_at", { ascending: false }).limit(100),
        ]);
        if (tRes.status === 404 || trRes.status === 404) {
          setSchemaMissing(true);
        } else {
          setSchemaMissing(false);
          setConnected(true);
          for (const row of tRes.data ?? []) supaTelemetry[(row as BotTelemetry).bot_id] = row as BotTelemetry;
          if (trRes.data) mergedTrades = trRes.data as BotTrade[];
          if (nRes.data) setNotes(nRes.data as BotNote[]);
        }
      } catch {
        setConnected(false);
      }
    }

    // ---------------------------------------------------------------- 3. live MT5 via the bridge
    let mt5Ok = false;
    try {
      const [mt5Res, ...cfgRes] = await Promise.all([
        fetch("/api/mt5/overview", { cache: "no-store" }),
        ...fleet.map((b) => fetch(`/api/configs/${encodeURIComponent(b.bot_id)}`, { cache: "no-store" })),
      ]);

      const cfgMap: Record<string, BotConfigRecord> = {};
      await Promise.all(
        fleet.map(async (b, i) => {
          try {
            const parsed = await cfgRes[i].json();
            if (parsed?.config) {
              cfgMap[b.bot_id] = { bot_id: b.bot_id, config_json: parsed.config, updated_at: "" };
            }
          } catch {
            /* a single unreadable config must not blank the whole page */
          }
        })
      );
      if (Object.keys(cfgMap).length) setConfigs((prev) => ({ ...prev, ...cfgMap }));

      const mt5Data = await mt5Res.json();
      if (mt5Data?.ok) {
        mt5Ok = true;
        setLocalMt5Connected(true);
        if (mt5Data.account) setAccount(mt5Data.account);
        if (mt5Data.quotes) setQuotes(mt5Data.quotes);

        const mt5Trades = groupMt5Deals((mt5Data.deals ?? []) as Mt5Deal[], magicToBot);
        if (mt5Trades.length > mergedTrades.length) mergedTrades = mt5Trades;

        const openPos: OpenPositionTelemetry[] = mt5Data.positions ?? [];
        setTelemetry(() => {
          const next: Record<string, BotTelemetry> = {};
          for (const b of fleet) {
            const own = openPos.filter((p) => p.magic === b.magic);
            const botTrades = mergedTrades.filter((t) => t.bot_id === b.bot_id);
            next[b.bot_id] = {
              ...skeletonFor(b),
              ...(supaTelemetry[b.bot_id] ?? {}),
              status: (b.status as BotTelemetry["status"]) ?? "UNKNOWN",
              balance: mt5Data.account?.balance ?? 0,
              equity: mt5Data.account?.equity ?? 0,
              open_positions: own,
              stats: computeTradesStats(botTrades),
            };
          }
          return next;
        });
        setTrades(mergedTrades);
        return;
      } else {
        setLocalMt5Connected(false);
      }
    } catch {
      setLocalMt5Connected(false);
    }

    // ---------------------------------------------------------------- 4. no live MT5
    if (!mt5Ok) {
      setTelemetry(() => {
        const next: Record<string, BotTelemetry> = {};
        for (const b of fleet) {
          const botTrades = mergedTrades.filter((t) => t.bot_id === b.bot_id);
          // 2026-12-01. The spread used to be the other way round, so the STALE stats blob written
          // into bot_telemetry overwrote the numbers computed from the live trade list. That is
          // why a Vanguard card read "13W / 3L, profit factor 1.95" -- copied verbatim from a
          // Supabase row -- next to a freshly computed net of -$992.84. Two sources, two time
          // windows, rendered as one row, and no way to tell from the screen.
          //
          // Anything derivable from the trades is now computed here and wins. The archived blob is
          // only a floor for a bot that has no trades in the window at all.
          const computed = computeTradesStats(botTrades);
          next[b.bot_id] = {
            ...skeletonFor(b),
            ...(supaTelemetry[b.bot_id] ?? {}),
            stats: botTrades.length > 0
              ? computed
              : { ...computed, ...(supaTelemetry[b.bot_id]?.stats ?? {}) },
          };
        }
        return next;
      });
      setTrades(mergedTrades);
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 10000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  /** Save a config. Returns the SERVER's verdict -- the old version always claimed success. */
  const updateConfig = async (
    botId: string,
    newConfig: Record<string, unknown>
  ): Promise<SaveResult> => {
    let result: SaveResult = { ok: false, error: "no response from the server" };
    try {
      const res = await fetch(`/api/configs/${encodeURIComponent(botId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newConfig),
      });
      const data = await res.json().catch(() => ({}));
      result = res.ok && data?.ok ? { ok: true } : { ok: false, error: data?.error ?? `HTTP ${res.status}` };
    } catch (e) {
      result = { ok: false, error: String(e) };
    }

    if (result.ok) {
      setConfigs((prev) => ({
        ...prev,
        [botId]: { bot_id: botId, config_json: newConfig, updated_at: new Date().toISOString() },
      }));
      if (supabase && !schemaMissing) {
        // Supabase is the archive, not the source of truth. A failure here does not undo the write
        // that already landed on the VPS, so it must not be reported as a failed save.
        await supabase
          .from("bot_configs")
          .upsert({ bot_id: botId, config_json: newConfig, updated_at: new Date().toISOString() });
      }
      await refreshAll();
    }
    return result;
  };

  /** Pause or resume. Hits the real route; state afterwards comes from the refresh, not from us. */
  const toggleBotEnabled = async (botId: string): Promise<SaveResult> => {
    const current = botsRef.current.find((b) => b.bot_id === botId);
    const action = current?.enabled === false ? "resume" : "pause";
    try {
      const res = await fetch(`/api/bots/${encodeURIComponent(botId)}/${action}`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      await refreshAll();
      return res.ok && data?.ok ? { ok: true } : { ok: false, error: data?.error ?? `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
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
        bots,
        fleetSource,
        fleetNote,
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
