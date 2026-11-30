"use client";

/**
 * Strategy-parameter editor.
 *
 * 2026-11-29. Two fixes:
 *  * It reported "Saved. The bot applies changes on restart or within 15s" unconditionally, because
 *    `updateConfig` threw the PUT response away. For three of the four bots the route wrote nothing
 *    at all and still answered `{ok:true}`. The server's verdict is shown now, success or failure.
 *  * `symbol` was presented as editable ("symbol IS editable for any MT5 asset"), but both Vanguard
 *    builds pin SYMBOL as a module constant and GG's lives in a nested block that a flat write would
 *    destroy. Identity and symbol are read-only here and the server refuses them as well.
 */

import React, { useState, useEffect } from "react";
import { X, Save, CheckCircle2, AlertTriangle, Info } from "lucide-react";
import { useLive } from "@/components/LiveProvider";

interface ConfigModalProps {
  botId: string;
  codeName: string;
  open: boolean;
  onClose: () => void;
}

/** Shown but never sent. The server enforces the same list, so the UI cannot be the only guard. */
const READONLY_KEYS = new Set([
  "bot_id",
  "code_name",
  "script",
  "magic",
  "version",
  "symbol",
  "symbols",
  "expected_login",
  "expected_server",
  "data_dir",
  "log",
]);

export function ConfigModal({ botId, codeName, open, onClose }: ConfigModalProps) {
  const { configs, bots, updateConfig } = useLive();
  const meta = bots.find((b) => b.bot_id === botId);
  const editable = meta?.config_editable !== false;

  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [errMsg, setErrMsg] = useState("");

  useEffect(() => {
    if (!open) return;
    setSavedMsg("");
    setErrMsg("");
    setDraft(configs[botId]?.config_json ? { ...configs[botId].config_json } : {});
  }, [botId, open, configs]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg("");
    setErrMsg("");
    try {
      const payload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(draft)) {
        if (READONLY_KEYS.has(k) || k.startsWith("_")) continue;
        payload[k] =
          typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : v;
      }
      const res = await updateConfig(botId, payload);
      if (res.ok) {
        setSavedMsg(
          meta?.engine === "python"
            ? "Saved to the bot config on the VPS. It is re-read on the next loop - no restart needed."
            : "Saved."
        );
      } else {
        setErrMsg(res.error ?? "The server refused the write. Nothing was changed.");
      }
    } finally {
      setSaving(false);
    }
  };

  const rows = Object.entries(draft).filter(([k]) => !k.startsWith("_"));
  const notes = rows.filter(([k]) => k.startsWith("_"));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${codeName} strategy parameters`}
    >
      <div className="card flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden">
        <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3">
          <h2 className="mono text-xs font-semibold text-fg">{codeName} — strategy parameters</h2>
          <button onClick={onClose} className="icon-btn ml-auto" aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {!editable && (
            <div className="flex items-start gap-2 border-b border-line py-3">
              <Info size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-label" />
              <p className="text-xs leading-snug text-label">
                {meta?.config_note ??
                  "This bot's settings are not editable from the dashboard."}
              </p>
            </div>
          )}
          {rows.length === 0 ? (
            <p className="px-1 py-6 text-center text-xs text-label">
              No parameters loaded for this bot.
            </p>
          ) : (
            rows.map(([k, val]) => {
              const ro = !editable || READONLY_KEYS.has(k);
              return (
                <div
                  key={k}
                  className="flex items-center justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
                >
                  <div className="min-w-0">
                    <label
                      htmlFor={`cfg-${k}`}
                      className="mono text-xs uppercase tracking-wide text-label"
                    >
                      {k.replace(/_/g, " ")}
                    </label>
                    {ro && <div className="micro mt-0.5">read-only</div>}
                  </div>
                  {typeof val === "boolean" ? (
                    <button
                      id={`cfg-${k}`}
                      type="button"
                      role="switch"
                      aria-checked={val}
                      disabled={ro}
                      onClick={() => setDraft((prev) => ({ ...prev, [k]: !val }))}
                      className="chip"
                      data-active={val}
                    >
                      {val ? "On" : "Off"}
                    </button>
                  ) : (
                    <input
                      id={`cfg-${k}`}
                      type="text"
                      readOnly={ro}
                      value={String(val ?? "")}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [k]: e.target.value }))}
                      className="field num w-36 text-right disabled:opacity-50"
                    />
                  )}
                </div>
              );
            })
          )}
          {notes.map(([k, v]) => (
            <p key={k} className="micro py-2 leading-snug">
              {String(v)}
            </p>
          ))}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-line bg-surface2 px-4 py-3">
          {savedMsg && (
            <span className="mono flex items-center gap-1.5 text-2xs text-buy">
              <CheckCircle2 size={14} strokeWidth={1.5} />
              {savedMsg}
            </span>
          )}
          {errMsg && (
            <span className="mono flex max-w-[22rem] items-start gap-1.5 text-2xs leading-snug text-sell">
              <AlertTriangle size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              {errMsg}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onClose} className="btn">
              Close
            </button>
            {editable && (
              <button onClick={handleSave} disabled={saving} className="btn-primary">
                <Save size={14} strokeWidth={1.5} />
                <span>{saving ? "Saving…" : "Save config"}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
