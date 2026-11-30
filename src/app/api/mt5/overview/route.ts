import { NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import { bridge } from "@/lib/bridge";

// 2026-11-29: Next 15 caches a GET route handler that never touches the request object, and this
// one reads live state, so a paused bot kept reporting itself as running until the server restarted.
// Caught by an end-to-end pause test, not by eye.
export const dynamic = "force-dynamic";
export const revalidate = 0;

// 2026-12-01. THIS ROUTE DID NOT GO THROUGH bridge().
//
// It hand-rolled its own fetch with only a Content-Type header, so once CMTA_BRIDGE_TOKEN was set
// on the VPS every request here came back 401. The route then fell through to its local-python
// fallback, which on Vercel hits `process.platform !== "win32"` and returns non_windows_host -- so
// LiveProvider never called setAccount() and the dashboard showed BALANCE $0.00 / EQUITY $0.00
// while the bridge was healthy and reporting $10,874.84 the whole time.
//
// It also read process.env.VPS_API_URL directly, which Next REPLACES at build time and which skips
// the Supabase discovery entirely -- so a quick-tunnel restart blanked the page until someone
// re-pasted the hostname into Vercel.
//
// bridge() solves all three: it sends X-CMTA-Token, reads the env at runtime, and falls through to
// the url the VPS published when a pinned one is stale.

const execFileAsync = promisify(execFile);

const PY_SCRIPT = `
import json, datetime, MetaTrader5 as mt5
if not mt5.initialize(timeout=4000):
    print(json.dumps({"ok": False, "error": str(mt5.last_error())}))
    raise SystemExit(0)
acc = mt5.account_info()
pos = mt5.positions_get() or []
since = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=30)
deals = mt5.history_deals_get(since, datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=1)) or []
xau_tick = mt5.symbol_info_tick("XAUUSD247z")
btc_tick = mt5.symbol_info_tick("BTCUSDz")
out = {
    "ok": True,
    "account": {
        "login": acc.login if acc else 0,
        "server": acc.server if acc else "",
        "balance": round(acc.balance, 2) if acc else 0.0,
        "equity": round(acc.equity, 2) if acc else 0.0,
        "margin_free": round(acc.margin_free, 2) if acc else 0.0,
        "profit": round(acc.profit, 2) if acc else 0.0,
    },
    "quotes": {
        "BTCUSDz": {"bid": btc_tick.bid, "ask": btc_tick.ask, "spread": round(btc_tick.ask - btc_tick.bid, 2)} if btc_tick else None,
        "XAUUSD247z": {"bid": xau_tick.bid, "ask": xau_tick.ask, "spread": round((xau_tick.ask - xau_tick.bid) * 1000, 0)} if xau_tick else None,
    },
    "positions": [
        {
            "ticket": p.ticket,
            "symbol": p.symbol,
            "magic": p.magic,
            "side": "BUY" if p.type == 0 else "SELL",
            "lots": p.volume,
            "entry_price": p.price_open,
            "current_price": p.price_current,
            "sl": p.sl,
            "tp": p.tp,
            "pnl": round(p.profit + p.swap, 2),
            "time_utc": datetime.datetime.fromtimestamp(p.time, datetime.timezone.utc).isoformat(),
        } for p in pos
    ],
    "deals": [
        {
            "ticket": d.ticket,
            "position_id": d.position_id,
            "symbol": d.symbol,
            "magic": d.magic,
            "entry": d.entry,
            "type": d.type,
            "volume": d.volume,
            "price": d.price,
            "profit": d.profit,
            "commission": d.commission,
            "swap": d.swap,
            "fee": d.fee,
            "time": d.time,
            "comment": d.comment,
        } for d in deals if d.position_id and d.type in (0, 1)
    ]
}
mt5.shutdown()
print(json.dumps(out))
`;

export async function GET() {
  const viaBridge = await bridge("/api/mt5/overview");
  if (viaBridge && viaBridge.status === 200) {
    const data = viaBridge.data as { ok?: boolean };
    if (data?.ok) return NextResponse.json({ ...data, source: "bridge" });
  }

  // Only reached when there is no bridge, or it refused. Keep the reason: a silent fallback to
  // "non_windows_host" is what made a token mismatch look like an idle dashboard.
  const bridgeError =
    viaBridge && viaBridge.status !== 200
      ? (viaBridge.data as { error?: string })?.error ?? `bridge returned ${viaBridge.status}`
      : "";

  if (process.platform !== "win32") {
    return NextResponse.json({ ok: false, reason: "non_windows_host", error: bridgeError });
  }
  try {
    const { stdout } = await execFileAsync("python", ["-c", PY_SCRIPT], { timeout: 6000 });
    return NextResponse.json({ ...JSON.parse(stdout), source: "local-mt5" });
  } catch (e) {
    return NextResponse.json({ ok: false, error: bridgeError || String(e) });
  }
}
