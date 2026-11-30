import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import {
  bridge,
  getBot,
  localConfigPath,
  rejectedProtectedKeys,
  PROTECTED_CONFIG_KEYS,
} from "@/lib/bridge";

// 2026-11-29: Next 15 caches a GET route handler that never touches the request object, and this
// one reads live files, so a paused bot kept reporting itself as running until the server restarted.
// Caught by an end-to-end pause test, not by eye.
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Bot configuration, read and write.
 *
 * 2026-11-29 REWRITE. Three defects, all reachable from the UI:
 *
 *  1. The old PUT handled `vanguard` and then fell through to `return NextResponse.json({ ok: true,
 *     config: body })` for EVERY other bot -- writing nothing and reporting success. GG and
 *     vanguard-v21 edits never touched a file, and `LiveProvider.updateConfig` never looked at the
 *     response anyway, so the UI showed "Saved" regardless. Nothing silently succeeds here now.
 *  2. The VPS forward ran BEFORE the protected-key check, so the careful merge-and-rename logic
 *     became dead code the moment VPS_API_URL was set -- i.e. in production. Validation happens
 *     first now, and only a validated body is forwarded.
 *  3. GET fell back to hardcoded literals that had drifted from the real configs, so the dashboard
 *     could display parameters no bot was running. A failed read is reported as a failure.
 */

async function readOnDisk(botId: string) {
  const bot = await getBot(botId);
  if (!bot) return { bot: null as null, path: null as string | null, cfg: null as Record<string, unknown> | null };
  const p = await localConfigPath(bot);
  if (!p) return { bot, path: null, cfg: null };
  try {
    return { bot, path: p, cfg: JSON.parse(await fs.readFile(p, "utf-8")) as Record<string, unknown> };
  } catch {
    return { bot, path: p, cfg: null };
  }
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ botId: string }> }
) {
  const { botId } = await context.params;

  const viaBridge = await bridge(`/api/configs/${encodeURIComponent(botId)}`);
  if (viaBridge && viaBridge.status === 200) {
    return NextResponse.json({ ...(viaBridge.data as object), source: "bridge" });
  }

  const { bot, cfg } = await readOnDisk(botId);
  if (!bot) {
    return NextResponse.json({ ok: false, error: `unknown bot_id '${botId}'` }, { status: 404 });
  }
  if (!bot.config_path) {
    return NextResponse.json({
      ok: true,
      bot_id: botId,
      config: null,
      config_editable: false,
      config_note: bot.config_note ?? "This bot has no editable config file.",
      source: "registry",
    });
  }
  if (!cfg) {
    return NextResponse.json(
      {
        ok: false,
        error:
          `Could not read ${bot.config_path} from this host, and the bridge did not answer. ` +
          `Showing nothing rather than stale defaults, which is what used to happen here.`,
      },
      { status: 503 }
    );
  }
  return NextResponse.json({
    ok: true,
    bot_id: botId,
    config: cfg,
    config_editable: Boolean(bot.config_editable),
    source: "local-file",
  });
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ botId: string }> }
) {
  const { botId } = await context.params;
  let incoming: Record<string, unknown>;
  try {
    incoming = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "body is not valid JSON" }, { status: 400 });
  }

  const bot = await getBot(botId);
  if (!bot) {
    return NextResponse.json({ ok: false, error: `unknown bot_id '${botId}'` }, { status: 404 });
  }
  if (!bot.config_editable) {
    return NextResponse.json(
      {
        ok: false,
        error:
          bot.config_note ??
          `${bot.name} has no dashboard-editable config. Nothing was written.`,
      },
      { status: 501 }
    );
  }

  // Strip the UI's own bookkeeping and the commentary keys before anything else looks at the body.
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(incoming)) {
    if (!k.startsWith("_")) clean[k] = v;
  }

  // Validate FIRST, against what is actually on disk where we can see it. The bridge repeats this
  // check on the VPS; doing it here too means a bad edit is refused with a clear message even when
  // the bridge is the one that will perform the write.
  const { cfg: onDisk, path: cfgPath } = await readOnDisk(botId);
  if (onDisk) {
    const rejected = rejectedProtectedKeys(clean, onDisk);
    if (rejected.length) {
      return NextResponse.json(
        {
          ok: false,
          error:
            `Refusing to change protected key(s): ${rejected.join(", ")}. ` +
            `Identity and symbol are fixed for a running bot - moving a magic mid-run orphans any ` +
            `open position, because the bot stops recognising its own trade.`,
          protected: PROTECTED_CONFIG_KEYS,
        },
        { status: 400 }
      );
    }
  }
  for (const k of PROTECTED_CONFIG_KEYS) delete clean[k];

  // The bridge owns the write when there is one: it is on the same machine as the bots.
  const viaBridge = await bridge(`/api/configs/${encodeURIComponent(botId)}`, {
    method: "PUT",
    body: clean,
  });
  if (viaBridge) {
    const data = (viaBridge.data ?? {}) as { ok?: boolean };
    if (viaBridge.status === 200 && data.ok) {
      return NextResponse.json({ ...(data as object), via: "bridge" });
    }
    // Only fall through to a local write if the bridge is unreachable. A bridge that answered with a
    // refusal is a real answer and must be shown, not worked around.
    if (viaBridge.status !== 502) {
      return NextResponse.json({ ...(data as object), via: "bridge" }, { status: viaBridge.status });
    }
  }

  if (!cfgPath || !onDisk) {
    return NextResponse.json(
      {
        ok: false,
        error:
          `Nothing was written. The bridge did not answer and ${bot.config_path} is not reachable ` +
          `from this host. Set VPS_API_URL to the tunnel URL.`,
        bridge: viaBridge?.data ?? null,
      },
      { status: 503 }
    );
  }

  try {
    const merged = { ...onDisk, ...clean };
    for (const k of PROTECTED_CONFIG_KEYS) {
      if (k in onDisk) merged[k] = onDisk[k];
    }
    const tmp = `${cfgPath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(merged, null, 2) + "\n", "utf-8");
    await fs.rename(tmp, cfgPath);
    return NextResponse.json({ ok: true, bot_id: botId, config: merged, via: "local atomic write" });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
