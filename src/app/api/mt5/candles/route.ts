import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import { bridge } from "@/lib/bridge";

// 2026-11-29: Next 15 caches a GET route handler that never touches the request object, and this
// one reads live state, so stale candles were served until the server restarted.
export const dynamic = "force-dynamic";
export const revalidate = 0;

// 2026-12-01. Same fix as api/mt5/overview: this route hand-rolled its own fetch with no
// X-CMTA-Token, so it has been getting 401 from the bridge ever since the token was introduced.
// It then fell through to the Binance fallback in LiveChartCanvas -- which is why the dashboard
// chart has been showing BTCUSDT rather than the broker's BTCUSDz feed, and why its prices did not
// match the terminal.
//
// `limit` is passed through so the caller can ask for more than the bridge default. The bridge
// still caps what it will return; raising that cap and adding from/to paging is Stage 2, not this
// change.

const execFileAsync = promisify(execFile);

const TF_MAP: Record<string, number> = {
  "1m": 1,
  "5m": 5,
  "15m": 15,
  "1h": 16385,
  "4h": 16388,
};

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol") || "XAUUSD247z";
  const tf = req.nextUrl.searchParams.get("tf") || "5m";
  const limit = req.nextUrl.searchParams.get("limit") || "";
  const mt5Tf = TF_MAP[tf] || 5;

  const qs =
    `?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}` +
    (limit ? `&limit=${encodeURIComponent(limit)}` : "");
  const viaBridge = await bridge(`/api/mt5/candles${qs}`);
  if (viaBridge && viaBridge.status === 200) {
    const data = viaBridge.data as { ok?: boolean; candles?: unknown[] };
    if (data?.ok && Array.isArray(data.candles) && data.candles.length > 0) {
      return NextResponse.json({ ...data, source: "bridge" });
    }
  }

  const bridgeError =
    viaBridge && viaBridge.status !== 200
      ? (viaBridge.data as { error?: string })?.error ?? `bridge returned ${viaBridge.status}`
      : "";

  if (process.platform !== "win32") {
    return NextResponse.json({
      ok: false,
      reason: "non_windows_host",
      error: bridgeError,
      candles: [],
    });
  }

  const script = `
import json, sys, MetaTrader5 as mt5
sym = sys.argv[1]
tf = int(sys.argv[2])
n = int(sys.argv[3])
if not mt5.initialize(timeout=4000):
    print(json.dumps({"ok": False, "error": "MT5 init failed", "candles": []}))
    raise SystemExit(0)
if not mt5.symbol_select(sym, True):
    print(json.dumps({"ok": False, "error": f"Symbol {sym} not found on MT5", "candles": []}))
    mt5.shutdown()
    raise SystemExit(0)
rates = mt5.copy_rates_from_pos(sym, tf, 0, n)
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
    const n = String(Math.min(5000, Math.max(50, parseInt(limit || "250", 10) || 250)));
    const { stdout } = await execFileAsync("python", ["-c", script, symbol, String(mt5Tf), n], {
      timeout: 6000,
    });
    return NextResponse.json({ ...JSON.parse(stdout), source: "local-mt5" });
  } catch (e) {
    return NextResponse.json({ ok: false, error: bridgeError || String(e), candles: [] });
  }
}
