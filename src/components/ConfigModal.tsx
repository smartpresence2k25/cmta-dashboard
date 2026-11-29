"use client";

import React, { useState, useEffect } from "react";
import { X, Save, CheckCircle2, AlertTriangle } from "lucide-react";
import { useLive } from "@/components/LiveProvider";

interface ConfigModalProps {
  botId: string;
  codeName: string;
  open: boolean;
  onClose: () => void;
}

// Keep only bot_id, magic and version readonly; symbol IS editable for any MT5 asset.
const READONLY_KEYS = new Set(["bot_id", "magic", "version"]);

export function ConfigModal({ botId, codeName, open, onClose }: ConfigModalProps) {
  const { configs, updateConfig } = useLive();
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
      const cleaned: Record<string, unknown> = { ...draft };
      for (const [k, v] of Object.entries(cleaned)) {
        if (
          !READONLY_KEYS.has(k) &&
          k !== "symbol" &&
          typeof v === "string" &&
          !isNaN(Number(v)) &&
          v.trim() !== ""
        ) {
          cleaned[k] = Number(v);
        }
      }
      const ok = await updateConfig(botId, cleaned);
      if (ok) {
        setSavedMsg("Saved. The bot applies changes on restart or within 15s.");
      } else {
        setErrMsg("Saved locally; Supabase sync failed (check SUPABASE_SCHEMA.sql).");
      }
    } finally {
      setSaving(false);
    }
  };

  const rows = Object.entries(draft).filter(([k]) => !READONLY_KEYS.has(k));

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
          {rows.length === 0 ? (
            <p className="px-1 py-6 text-center text-xs text-label">
              No parameters loaded for this bot yet.
            </p>
          ) : (
            rows.map(([k, val]) => (
              <div
                key={k}
                className="flex items-center justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
              >
                <div className="min-w-0">
                  <label htmlFor={`cfg-${k}`} className="mono text-xs uppercase tracking-wide text-label">
                    {k.replace(/_/g, " ")}
                  </label>
                  {k === "symbol" && (
                    <div className="micro mt-0.5">Any valid MT5 symbol, e.g. BTCUSDz, XAUUSD247z</div>
                  )}
                </div>
                {typeof val === "boolean" ? (
                  <button
                    id={`cfg-${k}`}
                    type="button"
                    role="switch"
                    aria-checked={val}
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
                    value={String(val ?? "")}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [k]: e.target.value }))}
                    className="field num w-36 text-right"
                  />
                )}
              </div>
            ))
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-line bg-surface2 px-4 py-3">
          {savedMsg && (
            <span className="mono flex items-center gap-1.5 text-2xs text-buy">
              <CheckCircle2 size={14} strokeWidth={1.5} />
              {savedMsg}
            </span>
          )}
          {errMsg && (
            <span className="mono flex items-center gap-1.5 text-2xs text-warn">
              <AlertTriangle size={14} strokeWidth={1.5} />
              {errMsg}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onClose} className="btn">
              Close
            </button>
            <button onClick={handleSave} disabled={saving} className="btn-primary">
              <Save size={14} strokeWidth={1.5} />
              <span>{saving ? "Saving…" : "Save config"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
