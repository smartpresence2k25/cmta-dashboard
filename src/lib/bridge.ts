/**
 * Server-side access to the VPS bridge, plus the local-registry fallback.
 *
 * 2026-11-29. Before this file, the bot list was hardcoded in six places that had drifted out of
 * agreement: bots/page.tsx, two spots in LiveProvider.tsx, api/configs/[botId]/route.ts,
 * cmta_bridge.py and telemetry_sync.py. Adding a bot meant editing all six and the dashboard still
 * disagreed with the supervisor about which bots existed. There is one list now, bots/registry.json,
 * and it is read either from the bridge (when VPS_API_URL points at the VPS) or straight off disk
 * (when Next.js runs on the same machine as the bots).
 *
 * VPS_API_URL        the tunnel URL. Server-side only - never NEXT_PUBLIC, or the browser would talk
 *                    to the VPS directly and the token below would be public.
 * VPS_API_TOKEN      must match CMTA_BRIDGE_TOKEN on the bridge. Injected here, server-side, so it
 *                    never reaches the browser bundle.
 */
import fs from "fs/promises";
import path from "path";

export interface RegistryBot {
  bot_id: string;
  name: string;
  version?: string;
  engine: "python" | "mql5";
  magic: number;
  symbol: string;
  description?: string;
  config_path?: string | null;
  config_editable?: boolean;
  config_note?: string | null;
  log_path?: string | null;
  heartbeat_timeout_s?: number;
  expect_low_win_rate?: boolean;
  notes?: string;
  status?: string;
  enabled?: boolean;
  open_positions?: unknown[];
  balance?: number;
  equity?: number;
  heartbeat?: unknown;
}

/**
 * Read an env var at RUNTIME.
 *
 * 2026-11-30, found by an end-to-end test rather than by eye. Next/webpack REPLACES statically
 * analyzable `process.env.FOO` references with their BUILD-TIME value, so any variable that only
 * exists when the server actually runs reads back as `undefined`. That silently disabled the whole
 * Supabase URL discovery path: the lookup returned early and the dashboard fell back to the local
 * registry while insisting nothing was wrong. Going through a dynamic key defeats the substitution,
 * so the value is read from the real environment every time.
 */
function envVar(name: string): string {
  const env = process.env as Record<string, string | undefined>;
  return (env[name] ?? "").trim();
}

/**
 * Where the bridge is. Resolved, not hardcoded, because a cloudflared QUICK tunnel gets a new random
 * hostname every time it restarts -- and the supervisor restarts it whenever it dies. Pasting the URL
 * into Vercel means re-pasting it after every restart, and in between the dashboard just shows
 * nothing.
 *
 * Order:
 *   1. VPS_API_URL          -- set this when you have a NAMED tunnel with a stable hostname. Always wins.
 *   2. Supabase runtime_config.bridge_url -- the VPS publishes its CURRENT url there on every tunnel
 *      start, so a quick tunnel keeps working with nothing to do by hand.
 *
 * The lookup uses the SERVICE-ROLE key and happens server-side only. runtime_config is not readable
 * by anon, so publishing the url there does not hand it to anyone who loads the dashboard.
 */
const staticUrl = () => envVar("VPS_API_URL").replace(/\/$/, "");
let discovered: { url: string; at: number } | null = null;
const DISCOVERY_TTL_MS = 30_000;

/**
 * 2026-12-01. VPS_API_URL used to WIN OUTRIGHT, and that is how the dashboard went completely dark
 * after a tunnel restart: a hostname pinned in Vercel points at a quick tunnel that no longer
 * exists, every call fails, and the discovery built precisely to survive this never runs because
 * the pinned value short-circuited it. A pin is a preference, not a promise that the host is alive.
 *
 * Both candidates are returned now, static first, and `bridge()` falls through to the next one when
 * a candidate cannot be reached. A stale pin costs one failed request instead of the whole page.
 */
async function bridgeCandidates(): Promise<string[]> {
  const out: string[] = [];
  const pinned = staticUrl();
  if (pinned) out.push(pinned);
  const found = await discoverBridgeUrl({ ignoreStatic: true });
  if (found && found !== pinned) out.push(found);
  return out;
}

async function discoverBridgeUrl(opts?: { ignoreStatic?: boolean }): Promise<string> {
  const STATIC_URL = staticUrl();
  if (STATIC_URL && !opts?.ignoreStatic) return STATIC_URL;
  if (discovered && Date.now() - discovered.at < DISCOVERY_TTL_MS) return discovered.url;

  // SUPABASE_URL first, deliberately. NEXT_PUBLIC_* values are INLINED AT BUILD TIME, so reading one
  // here would bake in whatever the build machine had and ignore the hosting environment entirely --
  // which is exactly how this lookup silently queried the wrong project in testing.
  const url = envVar("SUPABASE_URL") || envVar("NEXT_PUBLIC_SUPABASE_URL");
  const key = envVar("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return "";
  try {
    const res = await fetch(
      `${url.replace(/\/$/, "")}/rest/v1/runtime_config?key=eq.bridge_url&select=value`,
      {
        cache: "no-store",
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return discovered?.url ?? "";
    const rows = (await res.json()) as Array<{ value?: string }>;
    const found = (rows?.[0]?.value || "").replace(/\/$/, "");
    if (found) discovered = { url: found, at: Date.now() };
    return found || (discovered?.url ?? "");
  } catch {
    // Keep the last good value rather than going blind on one slow lookup.
    return discovered?.url ?? "";
  }
}

/** For messages shown to the user. Empty string when nothing is configured or published yet. */
export async function bridgeUrl(): Promise<string> {
  return discoverBridgeUrl();
}

function bridgeHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const token = envVar("VPS_API_TOKEN");
  if (token) h["X-CMTA-Token"] = token;
  return h;
}

/**
 * Call the bridge. Returns null when no bridge is configured at all.
 *
 * Every candidate is tried in turn, so a stale pinned hostname falls through to the one the VPS
 * published. A candidate that ANSWERS -- including with 401 or 404 -- is the live bridge and its
 * response is returned as-is; only an unreachable host moves on to the next candidate.
 */
export async function bridge(
  route: string,
  init?: { method?: string; body?: unknown }
): Promise<{ status: number; data: unknown } | null> {
  const bases = await bridgeCandidates();
  if (bases.length === 0) return null;

  let lastError = "";
  for (const base of bases) {
    try {
      const res = await fetch(`${base}${route}`, {
        method: init?.method ?? "GET",
        cache: "no-store",
        headers: bridgeHeaders(),
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(8000),
      });
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        data = { ok: false, error: `bridge returned ${res.status} with a non-JSON body` };
      }
      if (res.status === 401) {
        // Worth saying plainly: this is a token mismatch, not an outage. VPS_API_TOKEN in Vercel
        // must equal CMTA_BRIDGE_TOKEN in the VPS .env. Leaving this as a bare 401 is how the
        // account header sat at $0.00 while the bridge was healthy the whole time.
        data = {
          ok: false,
          error:
            "bridge rejected the token (401). VPS_API_TOKEN in Vercel must match " +
            "CMTA_BRIDGE_TOKEN in the VPS .env.",
        };
      }
      return { status: res.status, data };
    } catch (e) {
      lastError = String(e);
      // try the next candidate; a dead pinned hostname must not end the attempt
    }
  }
  // Deliberately surfaced rather than swallowed. The previous build had empty catch blocks here,
  // so a dead tunnel looked exactly like an idle dashboard: no data, no error, no explanation.
  return {
    status: 502,
    data: {
      ok: false,
      error: `bridge unreachable on ${bases.length} candidate url(s): ${lastError}`,
    },
  };
}

/** Candidate locations of bots/registry.json when Next.js runs beside the bots. */
function registryCandidates(): string[] {
  return [
    path.resolve(process.cwd(), "..", "bots", "registry.json"),
    path.resolve(process.cwd(), "bots", "registry.json"),
  ];
}

export async function readLocalRegistry(): Promise<{ bots: RegistryBot[]; retired: unknown[] } | null> {
  for (const p of registryCandidates()) {
    try {
      const raw = await fs.readFile(p, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.bots)) {
        return { bots: parsed.bots as RegistryBot[], retired: parsed.retired ?? [] };
      }
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

/** Resolve one bot's registry entry, bridge first then local disk. */
export async function getBot(botId: string): Promise<RegistryBot | null> {
  const viaBridge = await bridge("/api/bots");
  const fromBridge = (viaBridge?.data as { bots?: RegistryBot[] } | undefined)?.bots;
  if (Array.isArray(fromBridge)) {
    const hit = fromBridge.find((b) => b.bot_id === botId);
    if (hit) return hit;
  }
  const local = await readLocalRegistry();
  return local?.bots.find((b) => b.bot_id === botId) ?? null;
}

/** Absolute path of a bot's config on this machine, or null if it is not reachable from here. */
export async function localConfigPath(bot: RegistryBot): Promise<string | null> {
  if (!bot.config_path) return null;
  for (const root of [path.resolve(process.cwd(), ".."), process.cwd()]) {
    const p = path.resolve(root, bot.config_path);
    try {
      await fs.access(p);
      return p;
    } catch {
      /* try the next root */
    }
  }
  return null;
}

/**
 * Is a bot allowed to open new trades? Read from its config on disk.
 *
 * 2026-11-29: the local-registry path used to hardcode `enabled: true`, so pausing a bot wrote
 * `enabled: false` to disk and the fleet view still reported it as running -- the same
 * "the UI believes its own command" bug the Pause button had in the first place, just moved.
 */
export async function localEnabled(bot: RegistryBot): Promise<boolean> {
  const p = await localConfigPath(bot);
  if (!p) return true;
  try {
    const v = (JSON.parse(await fs.readFile(p, "utf-8")) as Record<string, unknown>).enabled;
    if (typeof v === "string") return !["false", "0", "no", "off", ""].includes(v.trim().toLowerCase());
    return v === undefined ? true : Boolean(v);
  } catch {
    return true;
  }
}

/**
 * Keys the dashboard may never change. Identity keys orphan an open position if they move mid-run
 * (the bot stops recognising its own trade); `symbol` and `symbols` are excluded because both
 * Vanguard bots pin the symbol as a module constant and GG's is a nested block that a flat PUT
 * would destroy.
 */
export const PROTECTED_CONFIG_KEYS = [
  "bot_id",
  "code_name",
  "script",
  "magic",
  "symbol",
  "symbols",
  "expected_login",
  "expected_server",
  "data_dir",
  "log",
] as const;

export function rejectedProtectedKeys(
  incoming: Record<string, unknown>,
  onDisk: Record<string, unknown>
): string[] {
  const j = (v: unknown) => JSON.stringify(v ?? null);
  return PROTECTED_CONFIG_KEYS.filter((k) => k in incoming && j(incoming[k]) !== j(onDisk[k]));
}
