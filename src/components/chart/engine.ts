/* Canvas candle renderer with a per-bot trade overlay.
 *
 * Ported from the offline trade analyzer. It replaces lightweight-charts here for three reasons
 * that were all visible on the dashboard:
 *
 *   - The old chart could only ever hold the 250 bars the bridge would serve, so scrolling left
 *     showed nothing. This pages history in as the viewport moves.
 *   - Every trade older than those 250 bars had its marker clamped by the library onto the first
 *     candle, which is what produced the vertical stack of P&L labels down the left edge. Here a
 *     trade outside the loaded range simply is not drawn.
 *   - It replaced the whole series on every poll. This appends the last bar and repaints only the
 *     viewport.
 *
 * Framework-agnostic on purpose: React owns the DOM around it, this owns one canvas.
 */

export type TF = "1m" | "5m" | "15m" | "1h" | "4h";

export const TF_SEC: Record<TF, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
};

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface ChartTrade {
  id: number;
  bot_id: string;
  side: "BUY" | "SELL";
  lots: number;
  entry_price: number;
  exit_price: number;
  opened_at: number; // unix seconds
  closed_at: number;
  net: number;
  init_sl?: number | null;
  init_tp?: number | null;
}

export interface Theme {
  paper: string;
  panel: string;
  line: string;
  ink: string;
  muted: string;
  up: string;
  down: string;
  entry: string;
  exit: string;
}

export const DARK: Theme = {
  paper: "#0b0d0e",
  panel: "#121516",
  line: "#23272a",
  ink: "#e6e8ea",
  muted: "#8b9196",
  up: "#26c281",
  down: "#ef4d5f",
  entry: "#4da3ff",
  exit: "#ff5fb0",
};

export const BOT_COLORS = [
  "#4da3ff", "#ffb02e", "#c07cff", "#2ee6a8", "#ff6b9d", "#ffe066", "#6be8ff", "#ff9f7f",
];

const AXIS_W = 72;
const AXIS_H = 26;
const PAD_TOP = 18;
const PAD_BOT = 14;
const FONT = '11px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad2 = (n: number) => String(n).padStart(2, "0");

export interface HoverInfo {
  x: number;
  y: number;
  trade: ChartTrade;
}

export class ChartEngine {
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ro: ResizeObserver;

  candles: Candle[] = [];
  trades: ChartTrade[] = [];
  visibleBots = new Set<string>();
  botOrder: string[] = [];
  tf: TF = "1m";
  symbol = "";
  theme: Theme = DARK;

  showSlTp = true;
  showWindow = false;
  focus: number | null = null;

  private barW = 7;
  private rightIdx = 0;
  private lo = 0;
  private hi = 1;
  private autoScale = true;
  private mouse: { x: number; y: number } | null = null;
  private hoverIdx: number | null = null;
  private drag: {
    x: number; y: number; rightIdx: number; lo: number; hi: number; axis: boolean; moved: boolean;
  } | null = null;
  private W = 0; private H = 0; private plotW = 0; private plotH = 0;

  /** Fired when the viewport needs candles older than the ones loaded. */
  onNeedHistory: ((oldestTs: number) => void) | null = null;
  onHover: ((h: HoverInfo | null) => void) | null = null;
  onSelect: ((t: ChartTrade | null) => void) | null = null;
  onViewChange: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.cv = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d canvas context unavailable");
    this.ctx = ctx;

    this.cv.addEventListener("mousedown", this.onDown);
    this.cv.addEventListener("wheel", this.onWheel, { passive: false });
    // Touch: one finger pans, two fingers pinch. Without these the chart was completely inert on
    // a phone -- no pan, no zoom -- because mouse events never fire there.
    this.cv.addEventListener("touchstart", this.onTouchStart, { passive: false });
    this.cv.addEventListener("touchmove", this.onTouchMove, { passive: false });
    this.cv.addEventListener("touchend", this.onTouchEnd);
    this.cv.addEventListener("touchcancel", this.onTouchEnd);
    this.cv.addEventListener("dblclick", this.onDbl);
    this.cv.addEventListener("mouseleave", this.onLeave);
    window.addEventListener("mousemove", this.onMove);
    window.addEventListener("mouseup", this.onUp);

    this.ro = new ResizeObserver(() => this.resize());
    if (canvas.parentElement) this.ro.observe(canvas.parentElement);
    this.resize();
  }

  destroy() {
    this.ro.disconnect();
    this.cv.removeEventListener("mousedown", this.onDown);
    this.cv.removeEventListener("wheel", this.onWheel);
    this.cv.removeEventListener("touchstart", this.onTouchStart);
    this.cv.removeEventListener("touchmove", this.onTouchMove);
    this.cv.removeEventListener("touchend", this.onTouchEnd);
    this.cv.removeEventListener("touchcancel", this.onTouchEnd);
    this.cv.removeEventListener("dblclick", this.onDbl);
    this.cv.removeEventListener("mouseleave", this.onLeave);
    window.removeEventListener("mousemove", this.onMove);
    window.removeEventListener("mouseup", this.onUp);
  }

  // ------------------------------------------------------------------- data
  /** Replace the series. Keeps the viewport anchored on the same bar time where possible. */
  setCandles(list: Candle[], keepView = true) {
    const anchor = keepView && this.candles.length ? this.candles[this.clampIdx(this.rightIdx)].time : 0;
    this.candles = list;
    if (!list.length) return;
    this.rightIdx = anchor ? this.tsToIdx(anchor) : list.length - 1;
    this.clampRight();
    this.draw();
  }

  /** Merge an older page in front of the series without moving what the user is looking at. */
  prependCandles(older: Candle[]) {
    if (!older.length || !this.candles.length) return;
    const firstTs = this.candles[0].time;
    const keep = older.filter((c) => c.time < firstTs);
    if (!keep.length) return;
    const anchorTs = this.candles[this.clampIdx(this.rightIdx)].time;
    this.candles = keep.concat(this.candles);
    this.rightIdx = this.tsToIdx(anchorTs);
    this.clampRight();
    this.draw();
  }

  /** Live tick: update the last bar, or append a new one when the period rolls over. */
  updateLast(c: Candle) {
    const n = this.candles.length;
    if (!n) {
      this.candles = [c];
      this.rightIdx = 0;
      this.draw();
      return;
    }
    const atEnd = this.rightIdx >= n - 2;
    if (this.candles[n - 1].time === c.time) {
      this.candles[n - 1] = c;
    } else if (c.time > this.candles[n - 1].time) {
      this.candles.push(c);
      if (atEnd) this.rightIdx = this.candles.length - 1;
    }
    this.draw();
  }

  setTrades(list: ChartTrade[]) {
    this.trades = list;
    this.draw();
  }

  // --------------------------------------------------------------- geometry
  private clampIdx(i: number) {
    return Math.max(0, Math.min(this.candles.length - 1, i));
  }
  private idxToX(i: number) {
    return this.plotW - (this.rightIdx - i) * this.barW - this.barW / 2;
  }
  private xToIdx(x: number) {
    return Math.round(this.rightIdx - (this.plotW - x - this.barW / 2) / this.barW);
  }
  private priceToY(p: number) {
    const h = this.plotH - PAD_TOP - PAD_BOT;
    return PAD_TOP + ((this.hi - p) / (this.hi - this.lo)) * h;
  }
  private yToPrice(y: number) {
    const h = this.plotH - PAD_TOP - PAD_BOT;
    return this.hi - ((y - PAD_TOP) / h) * (this.hi - this.lo);
  }
  private tsToIdx(t: number) {
    const a = this.candles;
    if (!a.length) return 0;
    if (t <= a[0].time) return 0;
    if (t >= a[a.length - 1].time) return a.length - 1;
    let lo = 0, hi = a.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (a[m].time <= t) lo = m; else hi = m - 1;
    }
    return lo;
  }
  /** Sub-bar x, so a fill at 10:03:30 on a 5m bar sits 70% across it rather than at its centre. */
  private tsToX(t: number) {
    // Trades arrive from the provider before the first candle page lands, and React asks for
    // derived state immediately, so this is reachable with an empty series.
    if (!this.candles.length) return -1e6;
    const i = this.tsToIdx(t);
    const frac = Math.min(1, Math.max(0, (t - this.candles[i].time) / TF_SEC[this.tf]));
    return this.idxToX(i) + (frac - 0.5) * this.barW;
  }
  private range(): [number, number] {
    const count = Math.ceil(this.plotW / this.barW) + 2;
    return [Math.max(0, this.rightIdx - count), this.clampIdx(this.rightIdx + 1)];
  }
  private clampRight() {
    const n = this.candles.length;
    const min = Math.min(n - 1, Math.ceil((this.plotW / this.barW) * 0.15));
    const max = n - 1 + Math.floor((this.plotW / this.barW) * 0.3);
    this.rightIdx = Math.max(min, Math.min(max, this.rightIdx));
  }
  private applyScale() {
    if (!this.autoScale || !this.candles.length) return;
    const [a, b] = this.range();
    let lo = Infinity, hi = -Infinity;
    for (let i = a; i <= b; i++) {
      if (this.candles[i].low < lo) lo = this.candles[i].low;
      if (this.candles[i].high > hi) hi = this.candles[i].high;
    }
    const f = this.focusTrade();
    if (f) {
      for (const p of [f.init_sl, f.init_tp, f.entry_price, f.exit_price]) {
        if (p) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
      }
    }
    if (!isFinite(lo) || !isFinite(hi)) return;
    const pad = (hi - lo) * 0.08 || 1;
    this.lo = lo - pad; this.hi = hi + pad;
  }

  focusTrade() {
    return this.trades.find((t) => t.id === this.focus) ?? null;
  }
  botColor(id: string) {
    const i = this.botOrder.indexOf(id);
    return BOT_COLORS[(i < 0 ? 0 : i) % BOT_COLORS.length];
  }
  private shown() {
    return this.trades.filter((t) => this.visibleBots.has(t.bot_id));
  }

  // ----------------------------------------------------------------- render
  resize() {
    const parent = this.cv.parentElement;
    if (!parent) return;
    const r = parent.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.W = r.width; this.H = r.height;
    this.plotW = this.W - AXIS_W; this.plotH = this.H - AXIS_H;
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
    this.cv.style.width = `${r.width}px`;
    this.cv.style.height = `${r.height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  private niceStep(range: number, lines: number) {
    const raw = range / lines;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 2.5, 5, 10]) if (raw <= mag * m) return mag * m;
    return mag * 10;
  }

  draw() {
    const { ctx, theme } = this;
    if (!this.candles.length || this.plotW <= 0) return;
    this.applyScale();
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, this.W, this.H);

    const step = this.niceStep(this.hi - this.lo, Math.max(3, Math.floor(this.plotH / 70)));
    // No grid lines, by request -- only the tick positions the axes need.
    const [a, b] = this.range();
    const span = (b - a) * TF_SEC[this.tf];
    const tick = span > 259200 ? 86400 : span > 43200 ? 14400 : span > 10800 ? 3600 : 900;
    const vticks: Array<[number, number]> = [];
    for (let i = a; i <= b; i++) {
      if (this.candles[i].time % tick === 0) vticks.push([Math.round(this.idxToX(i)) + 0.5, this.candles[i].time]);
    }

    this.drawCandles(a, b);
    this.drawTradeWindows();
    this.drawTrades();
    this.drawFocusLines();
    this.drawAxes(step, vticks);
    this.drawCrosshair();

    // Ask for more history once the viewport is within a screen of the oldest bar we hold.
    if (a <= 2 && this.onNeedHistory) this.onNeedHistory(this.candles[0].time);
  }

  private drawCandles(a: number, b: number) {
    const { ctx, theme } = this;
    const w = Math.max(1, Math.floor(this.barW * 0.7));
    const half = Math.floor(w / 2);
    const thin = this.barW < 3;
    for (let i = a; i <= b; i++) {
      const c = this.candles[i];
      const col = c.close >= c.open ? theme.up : theme.down;
      const x = Math.round(this.idxToX(i));
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, Math.round(this.priceToY(c.high)) + 0.5);
      ctx.lineTo(x + 0.5, Math.round(this.priceToY(c.low)) + 0.5);
      ctx.stroke();
      if (thin) continue;
      const yo = this.priceToY(c.open), yc = this.priceToY(c.close);
      ctx.fillStyle = col;
      ctx.fillRect(x - half, Math.round(Math.min(yo, yc)), w, Math.max(1, Math.round(Math.abs(yc - yo))));
    }
  }

  private drawTradeWindows() {
    const { ctx } = this;
    for (const t of this.shown()) {
      if (!this.showWindow && t.id !== this.focus) continue;
      const x0 = this.tsToX(t.opened_at), x1 = this.tsToX(t.closed_at);
      if (x1 < -20 || x0 > this.plotW + 20) continue;
      ctx.fillStyle = t.net > 0 ? "rgba(38,194,129,0.10)" : "rgba(239,77,95,0.10)";
      ctx.fillRect(x0, 0, Math.max(1, x1 - x0), this.plotH);
      if (t.id === this.focus) {
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(Math.round(x0) + 0.5, 0.5, Math.max(1, x1 - x0), this.plotH - 1);
        ctx.setLineDash([]);
      }
    }
  }

  private drawTrades() {
    const { ctx, theme } = this;
    const multi = this.visibleBots.size > 1;
    const oldest = this.candles[0].time;
    const newest = this.candles[this.candles.length - 1].time + TF_SEC[this.tf];
    for (const t of this.shown()) {
      // A trade outside the loaded series is simply not drawn. Clamping it to the edge is what
      // produced the stack of labels on bar zero in the old chart.
      if (t.closed_at < oldest || t.opened_at > newest) continue;
      const col = this.botColor(t.bot_id);
      const xe = this.tsToX(t.opened_at), ye = this.priceToY(t.entry_price);
      const xx = this.tsToX(t.closed_at), yx = this.priceToY(t.exit_price);
      const focused = t.id === this.focus;

      if (xx > -40 && xe < this.plotW + 40) {
        ctx.strokeStyle = t.net > 0 ? "rgba(38,194,129,0.55)" : "rgba(239,77,95,0.55)";
        ctx.lineWidth = focused ? 2 : 1;
        ctx.beginPath(); ctx.moveTo(xe, ye); ctx.lineTo(xx, yx); ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (xe > -14 && xe < this.plotW + 14) {
        const r = focused ? 6.5 : 4.6;
        ctx.strokeStyle = theme.entry; ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(xe, ye); ctx.lineTo(xe, ye + (t.side === "BUY" ? 12 : -12));
        ctx.stroke(); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.arc(xe, ye, r, 0, 6.2832);
        ctx.fillStyle = theme.entry; ctx.fill();
        ctx.strokeStyle = focused ? "#fff" : theme.paper;
        ctx.lineWidth = focused ? 2 : 1.6; ctx.stroke();
        if (multi) {
          ctx.strokeStyle = col; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(xe, ye, r + 2.6, 0, 6.2832); ctx.stroke();
        }
        ctx.lineWidth = 1;
      }
      if (xx > -14 && xx < this.plotW + 14) {
        const s = focused ? 5.4 : 4.0;
        ctx.fillStyle = theme.exit;
        ctx.fillRect(xx - s, yx - s, s * 2, s * 2);
        ctx.strokeStyle = focused ? "#fff" : theme.paper;
        ctx.lineWidth = focused ? 2 : 1.6;
        ctx.strokeRect(xx - s, yx - s, s * 2, s * 2);
        if (multi) {
          ctx.strokeStyle = col; ctx.lineWidth = 2;
          ctx.strokeRect(xx - s - 2.6, yx - s - 2.6, (s + 2.6) * 2, (s + 2.6) * 2);
        }
        ctx.lineWidth = 1;
      }
    }
  }

  private drawFocusLines() {
    const t = this.focusTrade();
    if (!t || !this.showSlTp || !this.visibleBots.has(t.bot_id)) return;
    const { ctx, theme } = this;
    const x0 = Math.max(0, this.tsToX(t.opened_at));
    const line = (p: number | null | undefined, col: string, label: string) => {
      if (!p) return;
      const y = Math.round(this.priceToY(p)) + 0.5;
      ctx.strokeStyle = col; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(this.plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.font = FONT; ctx.textAlign = "left";
      ctx.fillText(`${label}  ${p.toFixed(2)}`, x0 + 5, y - 4);
    };
    line(t.init_sl, theme.down, "SL@entry");
    line(t.init_tp, theme.up, "TP@entry");
    line(t.entry_price, theme.entry, "entry");
  }

  private drawAxes(step: number, vticks: Array<[number, number]>) {
    const { ctx, theme } = this;
    // Same paper as the plot. A different fill here made the scale look like part of the page
    // chrome rather than part of the chart, which is why it did not read as draggable.
    ctx.fillStyle = theme.paper;
    ctx.fillRect(this.plotW, 0, AXIS_W, this.H);
    ctx.fillRect(0, this.plotH, this.W, AXIS_H);
    ctx.strokeStyle = theme.line;
    ctx.beginPath();
    ctx.moveTo(this.plotW + 0.5, 0); ctx.lineTo(this.plotW + 0.5, this.H);
    ctx.moveTo(0, this.plotH + 0.5); ctx.lineTo(this.W, this.plotH + 0.5);
    ctx.stroke();

    ctx.fillStyle = theme.muted; ctx.font = FONT; ctx.textAlign = "left";
    for (let p = Math.ceil(this.lo / step) * step; p <= this.hi; p += step) {
      const y = this.priceToY(p);
      if (y < 8 || y > this.plotH - 4) continue;
      ctx.fillText(p.toFixed(2), this.plotW + 6, y + 3);
    }
    ctx.textAlign = "center";
    let last = -1e9;
    for (const [x, t] of vticks) {
      if (x - last < 56 || x < 20 || x > this.plotW - 20) continue;
      const d = new Date(t * 1000);
      const lbl = d.getUTCHours() === 0 && d.getUTCMinutes() === 0
        ? `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`
        : `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
      ctx.fillText(lbl, x, this.plotH + 16);
      last = x;
    }

    const lastC = this.candles[this.candles.length - 1];
    const y = this.priceToY(lastC.close);
    if (y > 0 && y < this.plotH) {
      const col = lastC.close >= lastC.open ? theme.up : theme.down;
      ctx.fillStyle = col; ctx.fillRect(this.plotW + 1, y - 9, AXIS_W - 1, 18);
      ctx.fillStyle = "#07131c"; ctx.textAlign = "left";
      ctx.fillText(lastC.close.toFixed(2), this.plotW + 6, y + 3);
      ctx.strokeStyle = "rgba(255,255,255,0.14)"; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(this.plotW, Math.round(y) + 0.5);
      ctx.stroke(); ctx.setLineDash([]);
    }
  }

  private drawCrosshair() {
    if (!this.mouse) return;
    const { ctx, theme } = this;
    const { x, y } = this.mouse;
    if (x > this.plotW || y > this.plotH) return;
    ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, this.plotH);
    ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(this.plotW, Math.round(y) + 0.5);
    ctx.stroke(); ctx.setLineDash([]);
    ctx.font = FONT;
    ctx.fillStyle = theme.line; ctx.fillRect(this.plotW + 1, y - 9, AXIS_W - 1, 18);
    ctx.fillStyle = theme.ink; ctx.textAlign = "left";
    ctx.fillText(this.yToPrice(y).toFixed(2), this.plotW + 6, y + 3);
    const i = this.xToIdx(x);
    if (i >= 0 && i < this.candles.length) {
      const d = new Date(this.candles[i].time * 1000);
      const lbl = `${pad2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
      ctx.fillStyle = theme.line; ctx.fillRect(x - 46, this.plotH + 3, 92, 18);
      ctx.fillStyle = theme.ink; ctx.textAlign = "center";
      ctx.fillText(lbl, x, this.plotH + 15);
    }
  }

  /** OHLC of the bar under the cursor, or the newest one. For the React legend. */
  legendBar(): Candle | null {
    if (!this.candles.length) return null;
    const i = this.hoverIdx ?? this.clampIdx(this.rightIdx);
    return this.candles[this.clampIdx(i)];
  }
  tradesInView(): ChartTrade[] {
    if (!this.candles.length) return [];
    return this.shown().filter((t) => {
      const x = this.tsToX(t.opened_at);
      return x > 0 && x < this.plotW;
    });
  }

  // ------------------------------------------------------------ interaction
  private hit(x: number, y: number): ChartTrade | null {
    let best: ChartTrade | null = null, bestD = 11;
    for (const t of this.shown()) {
      const pts: Array<[number, number]> = [
        [this.tsToX(t.opened_at), this.priceToY(t.entry_price)],
        [this.tsToX(t.closed_at), this.priceToY(t.exit_price)],
      ];
      for (const [px, py] of pts) {
        const d = Math.hypot(px - x, py - y);
        if (d < bestD) { bestD = d; best = t; }
      }
    }
    return best;
  }

  private local(e: MouseEvent) {
    const r = this.cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: MouseEvent) => {
    if (!this.candles.length) return;
    const { x, y } = this.local(e);
    this.drag = { x, y, rightIdx: this.rightIdx, lo: this.lo, hi: this.hi, axis: x > this.plotW, moved: false };
  };

  private onUp = () => {
    if (this.drag && !this.drag.moved && !this.drag.axis) {
      const t = this.hit(this.drag.x, this.drag.y);
      this.focus = t ? t.id : null;
      this.onSelect?.(t);
      this.draw();
    }
    this.drag = null;
  };

  private onMove = (e: MouseEvent) => {
    if (!this.candles.length) return;
    const { x, y } = this.local(e);
    this.mouse = { x, y };
    if (this.drag) {
      if (Math.hypot(x - this.drag.x, y - this.drag.y) > 3) this.drag.moved = true;
      if (this.drag.axis) {
        this.autoScale = false;
        const mid = (this.drag.lo + this.drag.hi) / 2;
        const f = Math.exp((y - this.drag.y) / 180);
        this.lo = mid - (mid - this.drag.lo) * f;
        this.hi = mid + (this.drag.hi - mid) * f;
      } else {
        this.rightIdx = Math.round(this.drag.rightIdx - (x - this.drag.x) / this.barW);
        this.clampRight();
        // Dragging the chart body moves BOTH axes, as every trading chart does. Previously the
        // vertical half only worked once auto-scaling happened to be off, which it never is by
        // default -- so the chart simply would not pan up or down.
        const dy = y - this.drag.y;
        if (Math.abs(dy) > 2) {
          this.autoScale = false;
          const dp = (dy / (this.plotH - PAD_TOP - PAD_BOT)) * (this.drag.hi - this.drag.lo);
          this.lo = this.drag.lo + dp; this.hi = this.drag.hi + dp;
        }
      }
      this.onViewChange?.();
    } else {
      const i = this.xToIdx(x);
      this.hoverIdx = i >= 0 && i < this.candles.length && x < this.plotW ? i : null;
      const t = x < this.plotW && y < this.plotH ? this.hit(x, y) : null;
      this.onHover?.(t ? { x, y, trade: t } : null);
      this.cv.style.cursor = t ? "pointer" : "crosshair";
    }
    this.draw();
  };

  private onLeave = () => {
    this.mouse = null; this.hoverIdx = null;
    this.onHover?.(null);
    this.draw();
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.candles.length) return;
    e.preventDefault();
    const { x, y } = this.local(e);
    if (x > this.plotW) {
      // Over the price axis: zoom PRICE about the cursor, the way dragging the axis does.
      this.autoScale = false;
      const at = this.yToPrice(y);
      const f = e.deltaY < 0 ? 1 / 1.15 : 1.15;
      this.lo = at - (at - this.lo) * f;
      this.hi = at + (this.hi - at) * f;
      this.draw();
      return;
    }
    const anchor = this.xToIdx(x);
    this.barW = Math.min(44, Math.max(0.8, this.barW * (e.deltaY < 0 ? 1.18 : 1 / 1.18)));
    this.rightIdx = Math.round(anchor + (this.plotW - x - this.barW / 2) / this.barW);
    this.clampRight();
    this.onViewChange?.();
    this.draw();
  };

  private onDbl = () => { this.autoScale = true; this.draw(); };

  // ----------------------------------------------------------------- touch
  // One finger pans time and price. Two fingers pinch: horizontal spread changes bar width,
  // vertical spread changes the price scale, so both axes are reachable without a mouse.
  private touch: {
    x: number; y: number; rightIdx: number; lo: number; hi: number;
    dist: number; barW: number; axis: boolean; moved: boolean;
  } | null = null;

  private touchPoint(t: Touch) {
    const r = this.cv.getBoundingClientRect();
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }
  private spread(e: TouchEvent) {
    const a = this.touchPoint(e.touches[0]);
    const b = this.touchPoint(e.touches[1]);
    return { dx: Math.abs(a.x - b.x), dy: Math.abs(a.y - b.y), cx: (a.x + b.x) / 2 };
  }

  private onTouchStart = (e: TouchEvent) => {
    if (!this.candles.length) return;
    e.preventDefault();
    const p = this.touchPoint(e.touches[0]);
    let dist = 0;
    if (e.touches.length >= 2) {
      const s = this.spread(e);
      dist = Math.hypot(s.dx, s.dy);
    }
    this.touch = {
      x: p.x, y: p.y, rightIdx: this.rightIdx, lo: this.lo, hi: this.hi,
      dist, barW: this.barW, axis: p.x > this.plotW, moved: false,
    };
  };

  private onTouchMove = (e: TouchEvent) => {
    if (!this.touch || !this.candles.length) return;
    e.preventDefault();

    if (e.touches.length >= 2 && this.touch.dist > 0) {
      const s = this.spread(e);
      const now = Math.hypot(s.dx, s.dy);
      const f = now / this.touch.dist;
      if (s.dx >= s.dy) {
        this.barW = Math.min(44, Math.max(0.8, this.touch.barW * f));
        this.clampRight();
      } else {
        this.autoScale = false;
        const mid = (this.touch.lo + this.touch.hi) / 2;
        this.lo = mid - (mid - this.touch.lo) / f;
        this.hi = mid + (this.touch.hi - mid) / f;
      }
      this.touch.moved = true;
      this.onViewChange?.();
      this.draw();
      return;
    }

    const p = this.touchPoint(e.touches[0]);
    if (Math.hypot(p.x - this.touch.x, p.y - this.touch.y) > 4) this.touch.moved = true;

    if (this.touch.axis) {
      this.autoScale = false;
      const mid = (this.touch.lo + this.touch.hi) / 2;
      const f = Math.exp((p.y - this.touch.y) / 180);
      this.lo = mid - (mid - this.touch.lo) * f;
      this.hi = mid + (this.touch.hi - mid) * f;
    } else {
      this.rightIdx = Math.round(this.touch.rightIdx - (p.x - this.touch.x) / this.barW);
      this.clampRight();
      const dy = p.y - this.touch.y;
      if (Math.abs(dy) > 2) {
        this.autoScale = false;
        const dp = (dy / (this.plotH - PAD_TOP - PAD_BOT)) * (this.touch.hi - this.touch.lo);
        this.lo = this.touch.lo + dp; this.hi = this.touch.hi + dp;
      }
    }
    this.onViewChange?.();
    this.draw();
  };

  private onTouchEnd = (e: TouchEvent) => {
    // A tap that never moved selects a trade, the same as a click.
    if (this.touch && !this.touch.moved && !this.touch.axis) {
      const t = this.hit(this.touch.x, this.touch.y);
      this.focus = t ? t.id : null;
      this.onSelect?.(t);
      this.draw();
    }
    if (!e.touches || e.touches.length === 0) this.touch = null;
  };

  // ------------------------------------------------------------------- api
  fit() { this.autoScale = true; this.draw(); }
  toEnd() { this.rightIdx = this.candles.length - 1; this.clampRight(); this.draw(); }
  setFocus(id: number | null, centre = false) {
    this.focus = id;
    const t = this.focusTrade();
    if (t && centre) {
      const mid = Math.round((t.opened_at + t.closed_at) / 2);
      this.rightIdx = this.tsToIdx(mid) + Math.floor(this.plotW / this.barW / 2);
      this.clampRight();
      this.autoScale = true;
    }
    this.draw();
  }
}
