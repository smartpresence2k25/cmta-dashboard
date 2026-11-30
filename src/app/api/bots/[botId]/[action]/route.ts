import { NextResponse } from "next/server";
import fs from "fs/promises";
import { bridge, getBot, localConfigPath } from "@/lib/bridge";

/**
 * POST /api/bots/<botId>/pause   and   /resume
 *
 * 2026-11-29. The dashboard's Pause button used to write `enabled` into a config blob that NO bot
 * read, and the UI then rendered the paused state from the command it had just sent -- so it always
 * looked like it had worked. This is the real thing.
 *
 * Pausing stops NEW ENTRIES only. An open position keeps its broker SL/TP and keeps being managed,
 * because abandoning a live position is worse than declining to open another. No process is killed.
 *
 *   python bots  -> `enabled: false` in the bot's own config, which both Vanguard builds and MILES
 *                   now re-read live, so it takes effect within a loop and survives a restart.
 *   MQL5 EA      -> a flag file in MQL5/Files, because an external process cannot set an MT5 global
 *                   variable. The EA checks for it on every tick.
 */
export async function POST(
  _req: Request,
  context: { params: Promise<{ botId: string; action: string }> }
) {
  const { botId, action } = await context.params;
  if (action !== "pause" && action !== "resume") {
    return NextResponse.json(
      { ok: false, error: `unknown action '${action}' (expected pause or resume)` },
      { status: 404 }
    );
  }

  // The bridge is authoritative: it is the only thing that can touch MQL5/Files on the VPS.
  const viaBridge = await bridge(`/api/bots/${encodeURIComponent(botId)}/${action}`, { method: "POST" });
  if (viaBridge && viaBridge.status === 200) {
    return NextResponse.json({ ...(viaBridge.data as object), via: "bridge" });
  }

  // Local fallback: same filesystem as the bots (a dev machine).
  const bot = await getBot(botId);
  if (!bot) {
    return NextResponse.json(
      { ok: false, error: `unknown bot_id '${botId}'`, bridge: viaBridge?.data ?? null },
      { status: 404 }
    );
  }
  if (bot.engine === "mql5") {
    return NextResponse.json(
      {
        ok: false,
        error:
          `${bot.name} is an MQL5 EA, so pausing it means writing a flag file into the terminal's ` +
          `MQL5/Files on the VPS. Only the bridge can do that - set VPS_API_URL.`,
        bridge: viaBridge?.data ?? null,
      },
      { status: 503 }
    );
  }

  const cfgPath = await localConfigPath(bot);
  if (!cfgPath) {
    return NextResponse.json(
      {
        ok: false,
        error: `Cannot reach ${bot.config_path} from this host and the bridge did not answer, so nothing was changed.`,
        bridge: viaBridge?.data ?? null,
      },
      { status: 503 }
    );
  }

  try {
    const onDisk = JSON.parse(await fs.readFile(cfgPath, "utf-8"));
    const merged = { ...onDisk, enabled: action === "resume" };
    // tmp + rename, so a bot reading the file mid-write sees the old copy or the new one, never half.
    const tmp = `${cfgPath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(merged, null, 2) + "\n", "utf-8");
    await fs.rename(tmp, cfgPath);
    return NextResponse.json({
      ok: true,
      bot_id: bot.bot_id,
      enabled: merged.enabled,
      via: "local config write",
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
