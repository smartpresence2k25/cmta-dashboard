"use client";

import React, { useState } from "react";
import { Plus, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { TradeForensicDrawer } from "@/components/TradeForensicDrawer";
import {
  Badge,
  Empty,
  PageHeader,
  Panel,
  Stat,
  money,
  plain,
  pnlClass,
} from "@/components/ui";
import type { BotTrade } from "@/lib/types";

export default function NotesPage() {
  const { notes, trades, telemetry, addNote } = useLive();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [botId, setBotId] = useState("system");
  const [submitting, setSubmitting] = useState(false);
  const [selectedTrade, setSelectedTrade] = useState<BotTrade | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSubmitting(true);
    try {
      await addNote(title.trim(), content.trim(), botId, "NOTE");
      setTitle("");
      setContent("");
    } finally {
      setSubmitting(false);
    }
  };

  const totalNet = trades.reduce((acc, t) => acc + t.net_pnl, 0);
  const wins = trades.filter((t) => t.net_pnl > 0).length;
  const losses = trades.filter((t) => t.net_pnl < 0).length;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Desk notes"
        sub="Trade logs and observations, net of costs"
        actions={
          <div className="flex items-center gap-6">
            <Stat k="Trades" v={`${trades.length} (${wins}W / ${losses}L)`} />
            <Stat k="Net" v={money(totalNet)} cls={pnlClass(totalNet)} />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="Log an entry" className="self-start">
          <form onSubmit={handleCreate} className="flex flex-col gap-3">
            <div>
              <label htmlFor="note-scope" className="micro mb-1 block uppercase tracking-wide">
                Engine scope
              </label>
              <select
                id="note-scope"
                value={botId}
                onChange={(e) => setBotId(e.target.value)}
                className="field mono w-full"
              >
                <option value="system">System / portfolio</option>
                <option value="vanguard">Vanguard (Python)</option>
                <option value="mql5-cand80-gold">GG CAND-80 (MQL5)</option>
              </select>
            </div>

            <div>
              <label htmlFor="note-title" className="micro mb-1 block uppercase tracking-wide">
                Title
              </label>
              <input
                id="note-title"
                type="text"
                placeholder="e.g. Switched Vanguard to XAUUSD247z"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="field w-full"
              />
            </div>

            <div>
              <label htmlFor="note-body" className="micro mb-1 block uppercase tracking-wide">
                Observation
              </label>
              <textarea
                id="note-body"
                rows={5}
                placeholder="What happened, and what it means for the next change."
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="field w-full resize-y"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !title.trim() || !content.trim()}
              className="btn-primary"
            >
              <Plus size={14} strokeWidth={2} />
              <span>{submitting ? "Saving…" : "Save note"}</span>
            </button>
          </form>
        </Panel>

        <div className="flex flex-col gap-4 lg:col-span-2">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Object.values(telemetry).map((b) => (
              <Panel key={b.bot_id} title={b.bot_id} right={<Badge>{b.symbol}</Badge>}>
                <div className="micro">
                  {b.stats.wins}W / {b.stats.losses}L · PF{" "}
                  {b.stats.profit_factor == null ? "—" : b.stats.profit_factor.toFixed(2)}
                </div>
                <div className={`num mt-1 text-sm font-semibold ${pnlClass(b.stats.net_pnl)}`}>
                  {money(b.stats.net_pnl)} <span className="micro">30d net</span>
                </div>
              </Panel>
            ))}
          </div>

          <Panel title={`Notes (${notes.length})`} bodyClass="p-0">
            {notes.length === 0 ? (
              <Empty>
                No notes yet. Closed trades and manual observations appear here as they happen.
              </Empty>
            ) : (
              notes.map((n) => (
                <article
                  key={n.id}
                  className="flex flex-col gap-1.5 border-b border-line px-4 py-3 last:border-b-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge>{n.category}</Badge>
                    <h3 className="text-xs font-semibold text-fg">{n.title}</h3>
                    <span className="micro ml-auto">{new Date(n.created_at).toLocaleString()}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-label">{n.content}</p>
                </article>
              ))
            )}
          </Panel>

          <Panel title={`Trade ledger (${trades.length})`} right={<span className="micro">click to inspect</span>} bodyClass="p-0">
            {trades.length === 0 ? (
              <Empty>No closed trades in MT5 or Supabase history yet.</Empty>
            ) : (
              trades.slice(0, 30).map((t) => (
                <button
                  key={t.ticket}
                  onClick={() => setSelectedTrade(t)}
                  className="flex w-full cursor-pointer items-center gap-3 border-b border-line px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={t.side === "BUY" ? "buy" : "sell"}>
                        {t.side === "BUY" ? (
                          <ArrowUpRight size={10} strokeWidth={2} />
                        ) : (
                          <ArrowDownRight size={10} strokeWidth={2} />
                        )}
                        {t.side} {t.lots}
                      </Badge>
                      <span className="mono text-2xs font-semibold text-fg">{t.bot_id}</span>
                      <span className="micro">
                        {t.symbol} · #{t.ticket}
                      </span>
                    </div>
                    <div className="micro mt-1">
                      {plain(t.entry_price)} → {plain(t.exit_price)} · {t.exit_reason}
                    </div>
                  </div>
                  <span className={`num ml-auto text-sm font-semibold ${pnlClass(t.net_pnl)}`}>
                    {money(t.net_pnl)}
                  </span>
                </button>
              ))
            )}
          </Panel>
        </div>
      </div>

      <TradeForensicDrawer trade={selectedTrade} onClose={() => setSelectedTrade(null)} />
    </div>
  );
}
