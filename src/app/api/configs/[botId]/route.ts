import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

const VANGUARD_CFG = path.resolve(process.cwd(), "..", "bots", "Vanguard", "configs", "vanguard.json");

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ botId: string }> }
) {
  const { botId } = await context.params;
  if (botId === "vanguard") {
    try {
      const raw = await fs.readFile(VANGUARD_CFG, "utf-8");
      return NextResponse.json(JSON.parse(raw));
    } catch {
      return NextResponse.json({
        bot_id: "vanguard",
        symbol: "BTCUSDz",
        magic: 1001,
        fixed_lot: 0.01,
        max_spread_allowed: 15.0,
        entry_cooldown_seconds: 45,
        confluence_threshold: 7.5,
        atr_sl_mult: 1.5,
        atr_tp_mult: 3.5,
        enabled: true,
      });
    }
  }
  return NextResponse.json({
    bot_id: "mql5-cand80-gold",
    symbol: "XAUUSD247z",
    magic: 2002,
    lots: 0.01,
    max_spread_points: 60,
    atr_mult: 0.002,
    emergency_sl_atr: 3.0,
    enabled: true,
  });
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ botId: string }> }
) {
  const { botId } = await context.params;
  const body = await req.json();
  if (botId === "vanguard") {
    try {
      await fs.mkdir(path.dirname(VANGUARD_CFG), { recursive: true });
      await fs.writeFile(VANGUARD_CFG, JSON.stringify(body, null, 2) + "\n", "utf-8");
      return NextResponse.json({ ok: true, config: body });
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true, config: body });
}
