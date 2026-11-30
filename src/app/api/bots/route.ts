import { NextResponse } from "next/server";
import { bridge, readLocalRegistry, localEnabled, bridgeUrl, type RegistryBot } from "@/lib/bridge";

// 2026-11-29: Next 15 caches a GET route handler that never touches the request object, and this
// one reads live files, so a paused bot kept reporting itself as running until the server restarted.
// Caught by an end-to-end pause test, not by eye.
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * GET /api/bots -- the fleet, from bots/registry.json.
 *
 * This is what makes a new bot appear on the dashboard without a code change: add it to the registry
 * and its card shows up here. Everything the UI needs to render a card comes from this one route.
 *
 * Source order:
 *   1. the VPS bridge (VPS_API_URL), which enriches each bot with live status, open positions and,
 *      for the MQL5 EA, its heartbeat;
 *   2. bots/registry.json read straight off disk, for when Next.js runs beside the bots.
 *
 * `source` is returned so the UI can say where it is looking rather than quietly showing nothing,
 * which is what the old empty catch blocks did.
 */
export async function GET() {
  const viaBridge = await bridge("/api/bots");
  if (viaBridge && viaBridge.status === 200) {
    const data = viaBridge.data as { ok?: boolean; bots?: RegistryBot[] };
    if (data?.ok && Array.isArray(data.bots)) {
      return NextResponse.json({ ...data, source: "bridge" });
    }
  }

  const local = await readLocalRegistry();
  if (local) {
    // `enabled` is read from each config on disk, not assumed. Without this, pausing a bot wrote the
    // key and the fleet view kept reporting it as running.
    const withState = await Promise.all(
      local.bots.map(async (b) => {
        const enabled = await localEnabled(b);
        return { ...b, status: enabled ? "UNKNOWN" : "PAUSED", enabled };
      })
    );
    return NextResponse.json({
      ok: true,
      source: "local-registry",
      // Live status needs the broker, which only the bridge can see. UNKNOWN is honest; the previous
      // build inferred SCANNING from "no open position", so a crashed bot read as healthy forever.
      bots: withState,
      retired: local.retired,
      note: (await bridgeUrl())
        ? `Bridge at ${await bridgeUrl()} did not answer; showing the local registry with no live status. ${
            (viaBridge?.data as { error?: string } | undefined)?.error ?? ""
          }`.trim()
        : "No bridge URL yet: VPS_API_URL is unset and the VPS has not published one to Supabase " +
          "(runtime_config.bridge_url). Showing the registry only, with no live status.",
    });
  }

  return NextResponse.json(
    {
      ok: false,
      source: "none",
      bots: [],
      error:
        "No bot registry available. Set VPS_API_URL to the tunnel URL, or run this app next to bots/registry.json.",
    },
    { status: 503 }
  );
}
