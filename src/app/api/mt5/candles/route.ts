import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";

// 2026-11-29: Next 15 caches a GET route handler that never touches the request object, and this
// one reads live files, so a paused bot kept reporting itself as running until the server restarted.
// Caught by an end-to-end pause test, not by eye.
export const dynamic = "force-dynamic";
export const revalidate = 0;

const execFileAsync = promisify(execFile);

const TF_MAP: Record<string, number> = {
  "1m": 1,
  "5m": 5,
  "15m": 15,
  "1h": 16385,
};

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol") || "XAUUSD247z";
  const tf = req.nextUrl.searchParams.get("tf") || "5m";
  const mt5Tf = TF_MAP[tf] || 5;

  const vpsUrl = process.env.VPS_API_URL;
  if (vpsUrl) {
    try {
      const res = await fetch(
        `${vpsUrl.replace(/\/$/, "")}/api/mt5/candles?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}`,
        { cache: "no-store", headers: { "Content-Type": "application/json" } }
      );
      if (res.ok) {
        return NextResponse.json(await res.json());
      }
    } catch {
      // fallback
    }
  }

  if (process.platform !== "win32") {
    return NextResponse.json({ ok: false, reason: "non_windows_host", candles: [] });
  }

  const script = `
import json, sys, MetaTrader5 as mt5
sym = sys.argv[1]
tf = int(sys.argv[2])
if not mt5.initialize(timeout=4000):
    print(json.dumps({"ok": False, "error": "MT5 init failed", "candles": []}))
    raise SystemExit(0)
if not mt5.symbol_select(sym, True):
    print(json.dumps({"ok": False, "error": f"Symbol {sym} not found on MT5", "candles": []}))
    mt5.shutdown()
    raise SystemExit(0)
rates = mt5.copy_rates_from_pos(sym, tf, 0, 250)
tick = mt5.symbol_info_tick(sym)
mt5.shutdown()
if rates is None or len(rates) == 0:
    print(json.dumps({"ok": False, "error": f"No candle history for {sym}", "candles": []}))
    raise SystemExit(0)
candles = [{"time": int(r["time"]), "open": float(r["open"]), "high": float(r["high"]), "low": float(r["low"]), "close": float(r["close"]), "volume": int(r["tick_volume"])} for r in rates]
q = {"bid": tick.bid, "ask": tick.ask} if tick else None
print(json.dumps({"ok": True, "symbol": sym, "tf": tf, "quote": q, "candles": candles}))
`;

  try {
    const { stdout } = await execFileAsync("python", ["-c", script, symbol, String(mt5Tf)], {
      timeout: 6000,
    });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e), candles: [] });
  }
}
