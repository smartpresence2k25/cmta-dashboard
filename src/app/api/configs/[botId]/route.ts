import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

const VANGUARD_CFG = path.resolve(process.cwd(), "..", "bots", "Vanguard", "configs", "vanguard.json");
const GG_CFG = path.resolve(process.cwd(), "..", "bots", "gg", "config.json");
const GG_ORIG_CFG = path.resolve(process.cwd(), "..", "bots", "gg", "original_config.json");

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ botId: string }> }
) {
  const { botId } = await context.params;

  const vpsUrl = process.env.VPS_API_URL;
  if (vpsUrl) {
    try {
      const res = await fetch(`${vpsUrl.replace(/\/$/, "")}/api/configs/${encodeURIComponent(botId)}`, {
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
      });
      if (res.ok) {
        return NextResponse.json(await res.json());
      }
    } catch {
      // fallback
    }
  }
  if (botId === "vanguard") {
    try {
      const raw = await fs.readFile(VANGUARD_CFG, "utf-8");
      return NextResponse.json(JSON.parse(raw));
    } catch {
      // Local-preview fallback only, used when the file cannot be read. 2026-11-29: these numbers
      // had drifted from the real config (entry_cooldown_seconds said 45 where the bot uses 60),
      // so the dashboard could display parameters the bot was not running. Kept in step with
      // bots/Vanguard/configs/vanguard.json, and flagged so nobody mistakes it for live state.
      return NextResponse.json({
        _fallback: "vanguard.json could not be read - these are defaults, NOT the running config",
        bot_id: "vanguard",
        symbol: "BTCUSDz",
        magic: 1001,
        fixed_lot: 0.01,
        max_spread_allowed: 15.0,
        entry_cooldown_seconds: 60,
        confluence_threshold: 7.5,
        atr_sl_mult: 1.5,
        atr_tp_mult: 3.5,
        atr_be_trigger_mult: 0.85,
        atr_trail_trigger_mult: 1.15,
        atr_trail_dist_mult: 1.0,
        high_atr_obi_guard: 350.0,
        max_total_lots: 0.5,
        min_margin_level_pct: 300.0,
        min_free_margin_multiple: 5.0,
        heartbeat_seconds: 900,
        enabled: true,
      });
    }
  }
  if (botId === "vanguard-v21") {
    return NextResponse.json({
      bot_id: "vanguard-v21",
      code_name: "Vanguard v2.1",
      script: "bot.py",
      symbol: "BTCUSDz",
      magic: 26112503,
      strategy: "binance_orderflow_momentum_v1_1",
      max_lot: 0.05,
      risk_usd: 5.0,
      daily_loss_usd: 20.0,
      max_entries: 4,
      stop_distance: 90.0,
      target_distance: 120.0,
      max_hold_seconds: 60,
      cooldown_seconds: 60,
      enabled: true,
    });
  }
  if (botId === "gg-original") {
    try {
      const raw = await fs.readFile(GG_ORIG_CFG, "utf-8");
      return NextResponse.json(JSON.parse(raw));
    } catch {
      return NextResponse.json({
        bot_id: "gg-original",
        engine: "python",
        script: "original_live.py",
        symbols: ["XAUUSD247z", "BTCUSDz"],
        magic: 998898,
        lots: 0.01,
        max_spread_points: 60,
        atr_multiplier: 0.002,
        initial_stop: null,
        exits: ["python trailing stop", "opposing H1 signal"],
        enabled: true,
      });
    }
  }
  try {
    const raw = await fs.readFile(GG_CFG, "utf-8");
    return NextResponse.json(JSON.parse(raw));
  } catch {
    return NextResponse.json({
      bot_id: "gg",
      engine: "python",
      symbols: ["XAUUSD247z", "BTCUSDz"],
      magic: 998899,
      lots: 0.01,
      max_spread_points: 60,
      atr_mult: 0.002,
      initial_stop: null,
      exits: ["python trailing stop", "opposing H1 signal"],
      enabled: true,
    });
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ botId: string }> }
) {
  const { botId } = await context.params;
  const body = await req.json();

  const vpsUrl = process.env.VPS_API_URL;
  if (vpsUrl) {
    try {
      const res = await fetch(`${vpsUrl.replace(/\/$/, "")}/api/configs/${encodeURIComponent(botId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        return NextResponse.json(await res.json());
      }
    } catch {
      // fallback
    }
  }
  if (botId === "vanguard") {
    try {
      // 2026-11-29 (code audit D7). This used to write `body` verbatim, straight over the live
      // path. Three problems, all of them reachable from the dashboard UI:
      //   1. A direct fs.writeFile is not atomic, so the running bot could read a half-written
      //      file. Vanguard survives that, but only by luck of its try/except.
      //   2. The body was unvalidated, so a PUT carrying a different `magic` was persisted and the
      //      bot adopted it on the next restart -- ORPHANING any open position, because it would
      //      stop recognising its own trade. bot_config.save_bot_config protects exactly these keys
      //      and this route bypassed it entirely.
      //   3. A body that merely OMITTED `magic` left the file without it, and the shared loader
      //      then supplied the LIVE bot's 26112504 from DEFAULTS.
      // Fix: merge onto what is on disk, never let the identity keys move, write atomically.
      const PROTECTED = ["bot_id", "code_name", "script", "magic"] as const;

      let onDisk: Record<string, unknown> = {};
      try {
        onDisk = JSON.parse(await fs.readFile(VANGUARD_CFG, "utf-8"));
      } catch {
        return NextResponse.json(
          { ok: false, error: "vanguard.json is missing or unparseable; refusing to write a new one (the bot's identity keys live in it)" },
          { status: 409 }
        );
      }

      const incoming = (body ?? {}) as Record<string, unknown>;
      const rejected = PROTECTED.filter(
        (k) => k in incoming && JSON.stringify(incoming[k]) !== JSON.stringify(onDisk[k])
      );
      if (rejected.length) {
        return NextResponse.json(
          { ok: false, error: `refusing to change protected key(s): ${rejected.join(", ")}` },
          { status: 400 }
        );
      }

      const merged: Record<string, unknown> = { ...onDisk };
      for (const [k, v] of Object.entries(incoming)) {
        if (!(PROTECTED as readonly string[]).includes(k)) merged[k] = v;
      }
      for (const k of PROTECTED) merged[k] = onDisk[k];

      // Atomic: write beside the target, then rename over it, so a reader sees old or new, never half.
      const tmp = VANGUARD_CFG + ".tmp";
      await fs.writeFile(tmp, JSON.stringify(merged, null, 2) + "\n", "utf-8");
      await fs.rename(tmp, VANGUARD_CFG);
      return NextResponse.json({ ok: true, config: merged });
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true, config: body });
}
