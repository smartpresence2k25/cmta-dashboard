/** CMTA shared primitives.
 *
 * Every page used to hand-roll its own stat tile, status badge, P&L colour and empty state, which is how the app
 * ended up with 44 hex values and two visual languages. These are the only building blocks pages may use, and they
 * read their colours from the tokens in app/globals.css — never from a literal hex.
 *
 * Mirrors BIGMAKIT v2's pages/journal/parts.tsx (Tile / TradesTable / Pager) and shell grammar.
 */
import React from "react";

/* ---------- numbers ---------- */

/** signed money, always with an explicit sign so a gain never reads as a loss at a glance */
export function money(v: number, dp = 2): string {
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${v < 0 ? "-" : "+"}$${s}`;
}

/** unsigned money for balances and prices, where a sign would be noise */
export function plain(v: number, dp = 2): string {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
}

export const pnlClass = (v: number) => (v > 0 ? "text-buy" : v < 0 ? "text-sell" : "text-label");

/** a P&L figure: mono, tabular, signed, coloured by sign */
export function Pnl({ v, className = "", dp = 2 }: { v: number; className?: string; dp?: number }) {
  return <span className={`num ${pnlClass(v)} ${className}`}>{money(v, dp)}</span>;
}

/* ---------- page frame ---------- */

/** One page header for the whole app: mono title, optional sub, actions pushed right, hairline underneath.
 * Replaces the two rival header styles (text-3xl + space-y-8 vs text-xs + p-2.5). */
export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-line pb-3">
      <div className="min-w-0">
        <h1 className="mono truncate text-md font-semibold text-fg">{title}</h1>
        {sub && <p className="micro mt-0.5">{sub}</p>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A titled card with a hairline header strip. The one container pattern for a block of content. */
export function Panel({
  title,
  right,
  children,
  bodyClass = "p-4",
  className = "",
}: {
  title?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  bodyClass?: string;
  className?: string;
}) {
  return (
    <section className={`card flex min-h-0 flex-col overflow-hidden ${className}`}>
      {(title || right) && (
        <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-2">
          {title && <span className="mono text-xs font-semibold text-fg">{title}</span>}
          {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
        </div>
      )}
      <div className={`min-h-0 flex-1 ${bodyClass}`}>{children}</div>
    </section>
  );
}

/* ---------- data display ---------- */

/** label over number. The single stat primitive — `k` is the label, `v` the value. */
export function Tile({
  k,
  v,
  cls = "text-fg",
  hint,
  sub,
}: {
  k: string;
  v: string;
  cls?: string;
  hint?: string;
  sub?: string;
}) {
  return (
    <div className="inset px-3 py-2" title={hint}>
      <div className="micro uppercase tracking-wide">{k}</div>
      <div className={`num mt-0.5 text-sm font-semibold ${cls}`}>{v}</div>
      {sub && <div className="micro mt-0.5">{sub}</div>}
    </div>
  );
}

/** inline label + value, for dense header strips where a tile would be too tall */
export function Stat({ k, v, cls = "text-fg" }: { k: string; v: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <div className="micro uppercase tracking-wide">{k}</div>
      <div className={`num text-xs font-semibold ${cls}`}>{v}</div>
    </div>
  );
}

type Tone = "neutral" | "buy" | "sell" | "warn" | "lime";

const TONE: Record<Tone, string> = {
  neutral: "border-line bg-surface2 text-label",
  buy: "border-buy/35 bg-buy/12 text-buy",
  sell: "border-sell/35 bg-sell/12 text-sell",
  warn: "border-warn/35 bg-warn/12 text-warn",
  lime: "border-lime/35 bg-lime/12 text-lime",
};

/** a small tag: MAGIC 2002, BUY, PAUSED, WIN. Tinted by meaning, never by decoration. */
export function Badge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={`mono inline-flex items-center gap-1 rounded-control border px-1.5 py-0.5 text-2xs font-semibold ${TONE[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/** connection / engine state. Green = confirmed live, amber = degraded, grey = off. Never green on hope. */
export function StatusDot({ tone, title, className = "" }: { tone: Tone; title?: string; className?: string }) {
  const bg = tone === "buy" ? "bg-buy" : tone === "sell" ? "bg-sell" : tone === "warn" ? "bg-warn" : tone === "lime" ? "bg-lime" : "bg-faint";
  return <span title={title} className={`inline-block size-2 shrink-0 rounded-full ${bg} ${className}`} />;
}

/** horizontal meter. Used for win rate and fleet share; the fill carries the only colour. */
export function Meter({ pct, tone = "lime" }: { pct: number; tone?: Tone }) {
  const bg = tone === "buy" ? "bg-buy" : tone === "sell" ? "bg-sell" : tone === "warn" ? "bg-warn" : "bg-lime";
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface2">
      <div className={`h-full rounded-full ${bg}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

/** empty state: says what is missing and, where there is one, what to do about it (design system §8) */
export function Empty({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <p className="text-xs text-label">{children}</p>
      {action}
    </div>
  );
}

/** a failure the user must see: broker/server text verbatim, never swallowed */
export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="mono rounded-panel border border-sell/30 bg-sell/10 px-3 py-2 text-2xs text-sell">{children}</div>
  );
}
