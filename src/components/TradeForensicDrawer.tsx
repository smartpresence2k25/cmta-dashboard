"use client";

import React, { useEffect } from "react";
import { X, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { Badge, money, plain, pnlClass } from "@/components/ui";
import type { BotTrade } from "@/lib/types";

interface TradeForensicDrawerProps {
  trade: BotTrade | null;
  onClose: () => void;
}

/** one label/value row inside a forensic block */
function Row({ k, v, cls = "text-fg" }: { k: string; v: string; cls?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="micro">{k}</span>
      <span className={`num text-xs ${cls}`}>{v}</span>
    </div>
  );
}

export function TradeForensicDrawer({ trade, onClose }: TradeForensicDrawerProps) {
  useEffect(() => {
    if (!trade) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [trade, onClose]);

  if (!trade) return null;

  const isWin = trade.net_pnl > 0;
  const mfe = trade.mfe ?? Math.max(0, trade.net_pnl);
  const mae = trade.mae ?? Math.max(0, -trade.net_pnl);
  const totalExcursion = Math.max(mfe + mae, 1e-9);
  const mfePct = (mfe / totalExcursion) * 100;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-label={`Trade ${trade.ticket} forensic`}
    >
      <div className="scrollbar-hide flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-line bg-surface">
        <div className="sticky top-0 flex shrink-0 items-center gap-2 border-b border-line bg-surface px-4 py-3">
          {trade.side === "BUY" ? (
            <ArrowUpRight size={16} strokeWidth={2} className="text-buy" />
          ) : (
            <ArrowDownRight size={16} strokeWidth={2} className="text-sell" />
          )}
          <span className="mono text-xs font-semibold text-fg">Ticket #{trade.ticket}</span>
          <Badge tone={isWin ? "buy" : "sell"}>
            {isWin ? "WIN" : "LOSS"} {money(trade.net_pnl)}
          </Badge>
          <button onClick={onClose} className="icon-btn ml-auto" aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-4">
          <div className="grid grid-cols-2 gap-4 border-b border-line pb-4">
            <div>
              <div className="micro uppercase tracking-wide">Entry ({trade.symbol})</div>
              <div className="num mt-0.5 text-md font-semibold text-fg">
                {plain(trade.entry_price)}
              </div>
              <div className="micro mt-1">{new Date(trade.opened_at).toUTCString().slice(5, 22)}</div>
            </div>
            <div>
              <div className="micro uppercase tracking-wide">Exit</div>
              <div className="num mt-0.5 text-md font-semibold text-fg">
                {plain(trade.exit_price)}
              </div>
              <div className="micro mt-1">
                Held {trade.dur_sec ?? 0}s · {trade.lots} lot
              </div>
            </div>
          </div>

          {/* Excursion: how far the trade went the right way before it closed, against how far it went wrong.
           * This is the measurement that drove the Vanguard v2.2 trail change on 2026-11-28. */}
          <div>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <span className="num text-2xs text-sell">MAE -${mae.toFixed(2)}</span>
              <span className="micro uppercase tracking-wide">Excursion</span>
              <span className="num text-2xs text-buy">MFE +${mfe.toFixed(2)}</span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface2">
              <div className="h-full bg-sell" style={{ width: `${100 - mfePct}%` }} />
              <div className="h-full bg-buy" style={{ width: `${mfePct}%` }} />
            </div>
          </div>

          <div>
            <div className="micro mb-1.5 uppercase tracking-wide">Execution context</div>
            <div className="inset flex flex-col gap-1.5 px-3 py-2.5">
              <Row k="Engine" v={trade.bot_id} />
              <Row k="Symbol" v={trade.symbol} />
              <Row k="Exit reason" v={trade.exit_reason || "broker execution"} />
            </div>
          </div>

          <div>
            <div className="micro mb-1.5 uppercase tracking-wide">Accounting</div>
            <div className="inset flex flex-col gap-1.5 px-3 py-2.5">
              <Row k="Gross P&L" v={money(trade.gross ?? trade.net_pnl)} />
              <Row k="Commission and fees" v={money(trade.comm ?? 0)} cls="text-label" />
              <div className="mt-1 border-t border-line pt-2">
                <Row k="Net realised" v={money(trade.net_pnl)} cls={`font-semibold ${pnlClass(trade.net_pnl)}`} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
