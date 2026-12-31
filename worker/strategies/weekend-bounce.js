// Strategy: BTC weekend sell-off bounce (long only). PAPER TRADING ONLY.
//
// The one signal-and-fill module shared by the replay tests (tools/weekend-bounce/replay.mjs) and the live paper
// bot on the trading server. It has no network code and never places orders: it takes candles and returns
// signals and simulated fills. Rules are implemented exactly as specified; nothing here is tuned.
//
// Candles are [openTimeMs, open, high, low, close, volumeBTC], 15 minutes, UTC open times, CLOSED candles only.
//   signals:  Binance BTCUSDT and Coinbase BTC-USD spot candles (volume in BTC). Never Hyperliquid volume.
//   prices:   whatever series fills() is given: Hyperliquid perp "BTC" for live and Test B, Binance for Test A.
import "../../aureous/web/engine.js";
import {NYSE_FROM, NYSE_TO, NYSE_HOLIDAYS, NYSE_EARLY_CLOSES} from "./nyse-calendar.js";

export const STEP = 15 * 60 * 1000, HOUR = 3600000, DAY = 86400000;
export const CONFIG = {
  notional: 1000,            // USD per trade, 1x, no compounding
  makerFee: 0.00015,         // on the notional of each maker fill
  takerFee: 0.00045,         // on the notional of each taker fill
  triggerMultiple: 4,        // an off-hours candle at or above this starts a spike
  spikeMultiple: 2,          // spike candles are at or above this; the first one below is the quiet candle
  maxMove: -0.00001,         // signal only if the spike's move is at or below this
  baselineDays: 14,          // full UTC days before the current one
  entryWindowMs: 30 * 60000, // post-only buy lives this long from T
  holdMs: 4 * HOUR,          // exit time X = T + 4h (from T, not from the fill)
  exitWindowMs: 30 * 60000,  // post-only sell lives this long from X, then a taker exit
  entryThrough: 0.9999,      // the buy fills only if price trades BELOW orderPx * this
  exitThrough: 1.0001,       // the sell fills only if price trades ABOVE orderPx * this
  drawdownPause: 250,        // review rule: pause new entries at this paper drawdown (USD)
  minTrades: 50,             // review rule: no conclusions before this many filled trades
};

// ------------------------------------------------------------------ time and the NYSE calendar
const ET = new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short"});
const etCache = new Map();
/** {date: "YYYY-MM-DD", weekday: "Sat", minutes: minutes after midnight} in America/New_York (DST-aware). */
export function etParts(ms) {
  let r = etCache.get(ms);
  if (r) return r;
  const p = Object.fromEntries(ET.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  r = {date: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday, minutes: +p.hour * 60 + +p.minute, hour: +p.hour, minute: +p.minute};
  if (etCache.size > 200000) etCache.clear();
  etCache.set(ms, r);
  return r;
}
export const etString = ms => { const p = etParts(ms); return `${p.date} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`; };
export const utcDay = ms => Math.floor(ms / DAY) * DAY;

/** A candle is off-hours if it opens outside 9:30am-4:00pm ET, on a weekend or a full NYSE holiday;
 *  on 1:00pm early-close days, candles opening at or after 1:00pm are off-hours. */
export function isOffHours(openMs) {
  const p = etParts(openMs);
  if (p.weekday === "Sat" || p.weekday === "Sun") return true;
  if (p.date < NYSE_FROM || p.date > NYSE_TO) throw new Error(`NYSE calendar doesn't cover ${p.date}: run tools/weekend-bounce/make_nyse_calendar.py`);
  if (NYSE_HOLIDAYS.has(p.date)) return true;
  const close = NYSE_EARLY_CLOSES.has(p.date) ? 13 * 60 : 16 * 60;
  return p.minutes < 9 * 60 + 30 || p.minutes >= close;
}

// ------------------------------------------------------------------ baselines and multiples
export function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Baseline volume for UTC day `day`: median volume of off-hours candles opening in the 14 full UTC days before it.
 *  `byTime` maps open time -> candle. The current day is never included. */
export function baselineFor(byTime, day, cfg = CONFIG) {
  const vols = [];
  for (let t = day - cfg.baselineDays * DAY; t < day; t += STEP) {
    const c = byTime.get(t);
    if (c && isOffHours(t)) vols.push(c[5]);
  }
  return median(vols);
}
const index = candles => new Map(candles.map(c => [c[0], c]));

/** Multiples for every 15-minute slot from `from` to `to` (open times, inclusive).
 *  Returns [{t, multiple, offHours, binance, coinbase, coinbaseMissing, note}]. Market-hours candles are 0.
 *  A slot with no Binance candle, or before a full baseline exists, has multiple 0 and a note. */
export function multiples(binance, coinbase, from, to, cfg = CONFIG) {
  const B = index(binance), C = index(coinbase), base = new Map(), out = [];
  const baseOf = (day) => {
    if (!base.has(day)) base.set(day, {b: baselineFor(B, day, cfg), c: baselineFor(C, day, cfg)});
    return base.get(day);
  };
  for (let t = from; t <= to; t += STEP) {
    const off = isOffHours(t), b = B.get(t), c = C.get(t);
    const row = {t, offHours: off, multiple: 0, binance: b || null, coinbase: c || null, coinbaseMissing: !c, note: null};
    if (!off) { out.push(row); continue; }
    if (!b) { row.note = "binance candle missing"; out.push(row); continue; }
    const bl = baseOf(utcDay(t));
    if (!bl.b) { row.note = "no binance baseline"; out.push(row); continue; }
    const rb = b[5] / bl.b;
    if (c && bl.c) row.multiple = (rb + c[5] / bl.c) / 2;
    else { row.multiple = rb; row.note = c ? "no coinbase baseline: binance alone" : "coinbase candle missing: binance alone"; }
    row.baseB = bl.b; row.baseC = bl.c;
    out.push(row);
  }
  return out;
}

// ------------------------------------------------------------------ signals
/** Scan multiples (consecutive slots, oldest first) for signals. A spike still running at the end has no signal
 *  yet. Returns {signals, spikes, nextFrom}: nextFrom is the first slot a later scan should start from. */
export function findSignals(rows, cfg = CONFIG) {
  const signals = [], spikes = [];
  let i = 0;
  while (i < rows.length) {
    if (!(rows[i].multiple >= cfg.triggerMultiple)) { i++; continue; }
    let s = i;
    while (s > 0 && rows[s - 1].multiple >= cfg.spikeMultiple && rows[s - 1].t === rows[s].t - STEP) s--;
    let j = i + 1;
    while (j < rows.length && rows[j].multiple >= cfg.spikeMultiple) j++;
    if (j >= rows.length) return {signals, spikes, pending: {start: rows[s].t, trigger: rows[i].t}, nextFrom: rows[s].t};
    const start = rows[s], last = rows[j - 1], quiet = rows[j];
    const peak = Math.max(...rows.slice(s, j).map(r => r.multiple));
    const move = last.binance && start.binance ? last.binance[4] / start.binance[1] - 1 : null;
    const wd = etParts(start.t).weekday, weekend = wd === "Sat" || wd === "Sun";
    const spike = {start: start.t, trigger: rows[i].t, last: last.t, quiet: quiet.t, T: quiet.t + STEP, peak, move, weekendStart: weekend,
                   notes: rows.slice(s, j + 1).filter(r => r.note).map(r => `${etString(r.t)} ET: ${r.note}`)};
    spike.signal = move !== null && move <= cfg.maxMove && weekend;
    spikes.push(spike);
    if (spike.signal) signals.push(spike);
    i = j + 1;                                   // new triggers only in candles after the quiet candle
  }
  return {signals, spikes, pending: null, nextFrom: rows.length ? rows[rows.length - 1].t + STEP : null};
}

// ------------------------------------------------------------------ prices and sizes (Hyperliquid rules)
/** Hyperliquid price rule: at most 5 significant figures (and max decimals for the asset); integers are always valid. */
export const hlPrice = (px, szDecimals) => globalThis.Aureous.roundPx(px, szDecimals);
/** Size of $notional at px, rounded DOWN to the asset's szDecimals. */
export const hlSize = (notional, px, szDecimals) => globalThis.Aureous.roundSize(notional / px, szDecimals);

// ------------------------------------------------------------------ simulated fills
/** Simulate one signal's trade on a price series (map open time -> candle).
 *  opts: {szDecimals (null = no rounding, Test A), funding: [{time, rate}], oracle: (timeMs) => price, cfg, book}
 *  Fills use whole closed candles: the buy fills if a candle opening in [T, T+30m) has low < orderPx*0.9999;
 *  the sell fills if a candle opening in [X, X+30m) has high > Q*1.0001, else a taker exit at the close of the
 *  candle ending at X+30m. Touching the price is not a fill. */
export function simulate(signal, prices, opts = {}) {
  const cfg = opts.cfg || CONFIG, sz = opts.szDecimals ?? null;
  const T = signal.T, X = T + cfg.holdMs;
  const quietC = prices.get(signal.quiet);
  const out = {T, X, P: quietC ? quietC[4] : null, status: null};
  if (!quietC) return {...out, status: "NO_PRICE", reason: "no price candle for the quiet candle"};
  const P = quietC[4];
  let orderPx = sz === null ? P : hlPrice(P, sz);
  if (opts.book && opts.book.bestAsk != null && orderPx >= opts.book.bestAsk) {     // live: P would cross the book
    out.crossedAt = {P: orderPx, bestBid: opts.book.bestBid, bestAsk: opts.book.bestAsk};
    orderPx = sz === null ? opts.book.bestBid : hlPrice(opts.book.bestBid, sz);
  }
  const size = sz === null ? cfg.notional / orderPx : hlSize(cfg.notional, orderPx, sz);
  Object.assign(out, {orderPx, size});
  let fillCandle = null;
  for (let t = T; t < T + cfg.entryWindowMs; t += STEP) {
    const c = prices.get(t);
    if (!c) return {...out, status: "PENDING", reason: "entry window not closed yet"};
    if (c[3] < orderPx * cfg.entryThrough) { fillCandle = t; break; }
  }
  // what it would have made if the buy had filled at its exact price (shows what misses cost)
  const exit = exitFor(X, prices, cfg, sz, opts.book && opts.book.atX);
  if (exit.pending && fillCandle !== null) return {...out, status: "OPEN", fillTime: fillCandle};
  const ideal = exit.pending ? null : size * (exit.px - orderPx);
  if (fillCandle === null) return {...out, status: "MISSED", idealGross: ideal, exitIfFilled: exit.pending ? null : exit};
  const entryFee = size * orderPx * cfg.makerFee;
  const exitFee = size * exit.px * (exit.type === "maker" ? cfg.makerFee : cfg.takerFee);
  const funding = fundingCost(size, fillCandle, exit, opts.funding || [], opts.oracle);
  const gross = size * (exit.px - orderPx);
  return {...out, status: "FILLED", fillTime: fillCandle, Q: exit.Q, exitPx: exit.px, exitType: exit.type, exitTime: exit.time,
          fees: entryFee + exitFee, funding: funding.total, fundingHours: funding.hours,
          gross, afterFees: gross - entryFee - exitFee, net: gross - entryFee - exitFee - funding.total, idealGross: gross};
}
function exitFor(X, prices, cfg, sz, bookAtX) {
  const qc = prices.get(X - STEP);                      // the candle ending at X
  if (!qc) return {pending: true};
  let Q = sz === null ? qc[4] : hlPrice(qc[4], sz);
  if (bookAtX && bookAtX.bestBid != null && Q <= bookAtX.bestBid) Q = sz === null ? bookAtX.bestAsk : hlPrice(bookAtX.bestAsk, sz);   // live: would cross
  for (let t = X; t < X + cfg.exitWindowMs; t += STEP) {
    const c = prices.get(t);
    if (!c) return {pending: true};
    if (c[2] > Q * cfg.exitThrough) return {Q, px: Q, type: "maker", time: t, candle: t};
  }
  const tc = prices.get(X + cfg.exitWindowMs - STEP);   // the candle ending at X + 30m
  const px = bookAtX && bookAtX.takerBid != null ? bookAtX.takerBid : tc[4];
  return {Q, px, type: "taker", time: X + cfg.exitWindowMs, candle: tc[0]};
}
/** Funding on a long: at each hourly funding time while open, size * oracle * rate (positive rate: longs pay).
 *  Open from the fill candle's open (exclusive: a fill inside a candle opening exactly on the hour comes after that
 *  hour's funding) to the exit: a maker exit inside the candle opening at exit.time (that hour still charged), a
 *  taker exit at X+30m (exclusive). */
export function fundingCost(size, fillCandleOpen, exit, funding, oracle) {
  let total = 0; const hours = [];
  for (const f of funding) {
    const charged = f.time > fillCandleOpen && (exit.type === "maker" ? f.time <= exit.time : f.time < exit.time);
    if (!charged) continue;
    const px = oracle ? oracle(f.time) : null;
    if (px == null) continue;
    const pay = size * px * f.rate;
    total += pay; hours.push({time: f.time, rate: f.rate, oracle: px, pay});
  }
  return {total, hours};
}

// ------------------------------------------------------------------ ledger and reporting
/** Peak capital used: the most notional open at once across overlapping trades (each trade keeps its own ledger). */
export function peakCapital(trades) {
  const ev = [];
  for (const t of trades) if (t.status === "FILLED") { ev.push([t.fillTime, t.size * t.orderPx]); ev.push([t.exitTime, -t.size * t.orderPx]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let open = 0, peak = 0;
  for (const [, d] of ev) { open += d; peak = Math.max(peak, open); }
  return peak;
}
/** Summary over trades. pnlKey: "gross" | "afterFees" | "net". Drawdown is peak-to-trough of cumulative closed PnL in exit order. */
export function summarize(trades, pnlKey = "net") {
  const filled = trades.filter(t => t.status === "FILLED").sort((a, b) => a.exitTime - b.exitTime);
  const missed = trades.filter(t => t.status === "MISSED");
  let cum = 0, peak = 0, dd = 0;
  for (const t of filled) { cum += t[pnlKey]; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); }
  const wins = filled.filter(t => t[pnlKey] > 0), losses = filled.filter(t => t[pnlKey] <= 0);
  const top5 = filled.map(t => t[pnlKey]).sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const mean = filled.length ? cum / filled.length : null;
  let ci = null;
  if (filled.length >= CONFIG.minTrades) {
    const sd = Math.sqrt(filled.reduce((s, t) => s + (t[pnlKey] - mean) ** 2, 0) / (filled.length - 1));
    ci = [mean - 1.96 * sd / Math.sqrt(filled.length), mean + 1.96 * sd / Math.sqrt(filled.length)];
  }
  return {signals: trades.length, filled: filled.length, missed: missed.length, winRate: filled.length ? wins.length / filled.length : null,
          total: cum, maxDrawdown: dd, avgWin: wins.length ? wins.reduce((s, t) => s + t[pnlKey], 0) / wins.length : null,
          avgLoss: losses.length ? losses.reduce((s, t) => s + t[pnlKey], 0) / losses.length : null, withoutBest5: cum - top5,
          meanPerTrade: mean, ci95: ci, sampleTooSmall: filled.length < CONFIG.minTrades, peakCapital: peakCapital(trades),
          missedCost: missed.reduce((s, t) => s + (t.idealGross || 0), 0)};
}
