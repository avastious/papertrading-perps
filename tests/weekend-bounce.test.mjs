// Unit tests for the weekend-bounce paper strategy (worker/strategies/weekend-bounce.js).
//   node --test tests/weekend-bounce.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {isOffHours, etParts, multiples, findSignals, simulate, fundingCost, peakCapital, hlPrice, hlSize, baselineFor, STEP, DAY, HOUR, CONFIG}
  from "../worker/strategies/weekend-bounce.js";

const U = s => Date.parse(s + "Z");
// flat candles: price 100, volume v, every 15 minutes from a to b (exclusive)
function flat(a, b, v = 10, px = 100) { const out = []; for (let t = a; t < b; t += STEP) out.push([t, px, px, px, px, v]); return out; }

test("DST: the session opens at 9:30 ET in both winter and summer time", () => {
  // Fri 6 Mar 2026 (EST, UTC-5): 14:30 UTC = 9:30 ET open; 13:30 UTC = 8:30 ET off-hours
  assert.equal(isOffHours(U("2026-03-06T14:30")), false);
  assert.equal(isOffHours(U("2026-03-06T14:15")), true);
  // Mon 9 Mar 2026 (EDT, UTC-4, the day after clocks change): 13:30 UTC = 9:30 ET open
  assert.equal(isOffHours(U("2026-03-09T13:30")), false);
  assert.equal(isOffHours(U("2026-03-09T13:15")), true);
  // close: the 15:45 ET candle is in the session, the 16:00 ET candle is not (both sides of the November change)
  assert.equal(isOffHours(U("2026-10-30T19:45")), false); assert.equal(isOffHours(U("2026-10-30T20:00")), true);
  assert.equal(isOffHours(U("2026-11-02T20:45")), false); assert.equal(isOffHours(U("2026-11-02T21:00")), true);
  assert.equal(etParts(U("2026-11-01T05:30")).date, "2026-11-01");   // 1:30 ET, the hour that repeats
});

test("NYSE holidays, the 9 Jan 2025 closure, weekends and 1:00pm early closes", () => {
  assert.equal(isOffHours(U("2025-01-09T15:00")), true);              // national day of mourning, 10:00 ET
  assert.equal(isOffHours(U("2025-01-10T15:00")), false);
  assert.equal(isOffHours(U("2026-11-26T15:00")), true);              // Thanksgiving
  assert.equal(isOffHours(U("2026-07-03T15:00")), true);              // Independence Day observed
  assert.equal(isOffHours(U("2026-11-27T17:45")), false);             // day after Thanksgiving: 12:45 ET still open
  assert.equal(isOffHours(U("2026-11-27T18:00")), true);              // 1:00pm ET early close
  assert.equal(isOffHours(U("2026-12-24T18:00")), true);
  assert.equal(isOffHours(U("2026-12-26T15:00")), true);              // Saturday
  assert.throws(() => isOffHours(U("2031-06-02T15:00")), /calendar doesn't cover/);
});

test("baselines use only the 14 full UTC days before the current day, so no future candles", () => {
  const day = U("2026-06-15T00:00");
  const hist = flat(day - 20 * DAY, day + 2 * DAY, 10);
  const base = baselineFor(new Map(hist.map(c => [c[0], c])), day);
  const changed = hist.map(c => c[0] >= day ? [c[0], 100, 100, 100, 100, 999] : c);   // today and later change
  assert.equal(baselineFor(new Map(changed.map(c => [c[0], c])), day), base);
  const old = hist.map(c => c[0] < day - 14 * DAY ? [c[0], 100, 100, 100, 100, 999] : c); // older than 14 days
  assert.equal(baselineFor(new Map(old.map(c => [c[0], c])), day), base);
});

// a weekend spike: history at volume 10, then on Sat 13 Jun 2026 from 10:00 UTC volumes 25, 60, 30, then 10 (quiet)
function spikeData({coinbaseMissingAt = null, endPrice = 99} = {}) {
  const start = U("2026-05-25T00:00"), spikeAt = U("2026-06-13T10:00"), end = U("2026-06-14T12:00");
  const vols = {[spikeAt]: 25, [spikeAt + STEP]: 60, [spikeAt + 2 * STEP]: 30};
  const mk = () => flat(start, end, 10).map(c => vols[c[0]] ? [c[0], 100, 100, endPrice, c[0] === spikeAt + 2 * STEP ? endPrice : 100, vols[c[0]]] : c);
  const b = mk(), c = mk().filter(x => x[0] !== coinbaseMissingAt);
  return {b, c, spikeAt, start, end};
}

test("signal: trigger, spike start and end, move, weekend start, one signal per spike", () => {
  const {b, c, spikeAt} = spikeData();
  const rows = multiples(b, c, U("2026-06-12T00:00"), U("2026-06-14T11:45"));
  const {signals, spikes} = findSignals(rows);
  assert.equal(spikes.length, 1); assert.equal(signals.length, 1);
  const s = signals[0];
  assert.equal(s.start, spikeAt); assert.equal(s.trigger, spikeAt + STEP); assert.equal(s.last, spikeAt + 2 * STEP);
  assert.equal(s.quiet, spikeAt + 3 * STEP); assert.equal(s.T, spikeAt + 4 * STEP);
  assert.equal(s.peak, 6); assert.ok(Math.abs(s.move - (99 / 100 - 1)) < 1e-12);
  // a rise is no signal
  const up = spikeData({endPrice: 101});
  assert.equal(findSignals(multiples(up.b, up.c, U("2026-06-12T00:00"), U("2026-06-14T11:45"))).signals.length, 0);
});

test("no future candles: a spike that hasn't ended gives no signal yet, and later data doesn't change earlier signals", () => {
  const {b, c, spikeAt} = spikeData();
  const cut = spikeAt + 2 * STEP;                                     // the last spike candle has closed, the quiet one hasn't
  const early = findSignals(multiples(b.filter(x => x[0] <= cut), c.filter(x => x[0] <= cut), U("2026-06-12T00:00"), cut));
  assert.equal(early.signals.length, 0); assert.ok(early.pending);
  const full = findSignals(multiples(b, c, U("2026-06-12T00:00"), U("2026-06-14T11:45")));
  const later = b.map(x => x[0] > spikeAt + 3 * STEP ? [x[0], 100, 100, 100, 100, 500] : x);   // wild candles after the quiet one
  const again = findSignals(multiples(later, c, U("2026-06-12T00:00"), U("2026-06-14T11:45")));
  assert.deepEqual(again.signals[0], full.signals[0]);
});

test("a missing Coinbase candle uses Binance alone and says so", () => {
  const {b, c, spikeAt} = spikeData({coinbaseMissingAt: U("2026-06-13T10:15")});
  const rows = multiples(b, c, U("2026-06-13T10:00"), U("2026-06-13T10:30"));
  const r = rows.find(x => x.t === spikeAt + STEP);
  assert.equal(r.coinbaseMissing, true); assert.equal(r.multiple, 6); assert.match(r.note, /coinbase candle missing: binance alone/);
  assert.equal(rows[0].multiple, 2.5);                               // both exchanges: (2.5 + 2.5) / 2
});

test("market-hours candles have multiple 0", () => {
  const start = U("2026-06-01T00:00");
  const b = flat(start - 15 * DAY, start + DAY, 10).map(c => c[0] === U("2026-06-01T15:00") ? [c[0], 100, 100, 100, 100, 1000] : c);
  const rows = multiples(b, b, U("2026-06-01T15:00"), U("2026-06-01T15:00"));
  assert.equal(rows[0].offHours, false); assert.equal(rows[0].multiple, 0);
});

// a price series around one signal: T = 12:00 UTC, quiet candle 11:45 closes at P = 100
function priceSeries({entryLow = 99, exitHigh = 101, takerClose = 100.5, quietClose = 100} = {}) {
  const T = U("2026-06-13T12:00"), X = T + 4 * HOUR, m = new Map();
  for (let t = T - HOUR; t < X + HOUR; t += STEP) m.set(t, [t, 100, 100, 100, 100, 1]);
  m.set(T - STEP, [T - STEP, 100, 100, 100, quietClose, 1]);
  m.set(T + STEP, [T + STEP, 100, 100, entryLow, 100, 1]);                 // second candle of the entry window
  m.set(X - STEP, [X - STEP, 100, 100, 100, 100, 1]);                      // Q = 100
  m.set(X, [X, 100, exitHigh, 100, 100, 1]);
  m.set(X + STEP, [X + STEP, 100, 100, 100, takerClose, 1]);
  return {m, signal: {quiet: T - STEP, T}};
}

test("touching the price is not a fill; trading through it is", () => {
  let {m, signal} = priceSeries({entryLow: 100 * 0.9999});               // exactly P * 0.9999: not below it
  assert.equal(simulate(signal, m).status, "MISSED");
  ({m, signal} = priceSeries({entryLow: 100 * 0.9999 - 0.001}));
  const t = simulate(signal, m);
  assert.equal(t.status, "FILLED"); assert.equal(t.fillTime, signal.T + STEP); assert.equal(t.orderPx, 100);
  // exit: high exactly Q * 1.0001 is no maker fill, so it exits as a taker at the close of the candle ending at X + 30m
  ({m, signal} = priceSeries({exitHigh: 100 * 1.0001, takerClose: 100.5}));
  const x = simulate(signal, m);
  assert.equal(x.exitType, "taker"); assert.equal(x.exitPx, 100.5); assert.equal(x.exitTime, signal.T + 4 * HOUR + 30 * 60000);
  ({m, signal} = priceSeries({exitHigh: 100 * 1.0001 + 0.001}));
  const y = simulate(signal, m);
  assert.equal(y.exitType, "maker"); assert.equal(y.exitPx, 100);
  assert.ok(Math.abs(y.fees - (10 * 100 * CONFIG.makerFee * 2)) < 1e-9);   // maker in, maker out, on each fill's notional
  assert.ok(Math.abs(x.fees - (10 * 100 * CONFIG.makerFee + 10 * 100.5 * CONFIG.takerFee)) < 1e-9);
});

test("exit time is measured from T, not from the fill", () => {
  const {m, signal} = priceSeries();
  const t = simulate(signal, m);
  assert.equal(t.fillTime, signal.T + STEP);
  assert.equal(t.exitTime, signal.T + 4 * HOUR);                         // maker fill in the candle opening at X
});

test("overlapping trades keep their own ledgers; peak capital adds them up", () => {
  const a = {status: "FILLED", fillTime: 0, exitTime: 4 * HOUR, size: 0.01, orderPx: 100000};
  const b = {status: "FILLED", fillTime: 2 * HOUR, exitTime: 6 * HOUR, size: 0.0099, orderPx: 101000};
  const c = {status: "FILLED", fillTime: 7 * HOUR, exitTime: 8 * HOUR, size: 0.01, orderPx: 100000};
  assert.ok(Math.abs(peakCapital([a, b, c]) - (1000 + 999.9)) < 1e-6);
  assert.equal(peakCapital([a, {...b, fillTime: 4 * HOUR}]), 1000);        // one exits as the next fills
});

test("price and size rounding follow Hyperliquid's rules", () => {
  assert.equal(hlPrice(50455.37, 5), 50455);                              // 5 significant figures
  assert.equal(hlPrice(123456.7, 5), 123457);                             // integers are always valid
  assert.equal(hlPrice(9876.54, 5), 9876.5);
  assert.equal(hlSize(1000, 50455, 5), 0.01981);                          // rounded down to szDecimals
  const {m, signal} = priceSeries({quietClose: 50455.37});
  const t = simulate(signal, new Map([...m].map(([k, c]) => [k, k === signal.quiet ? [k, 1, 1, 1, 50455.37, 1] : [k, 50000, 50000, 49000, 50000, 1]])), {szDecimals: 5});
  assert.equal(t.orderPx, 50455); assert.equal(t.size, 0.01981);
});

test("funding is charged at each hourly funding time while the position is open, longs pay a positive rate", () => {
  const H0 = U("2026-06-13T10:00"), f = [0, 1, 2, 3, 4, 5, 6].map(i => ({time: H0 + i * HOUR, rate: 0.0001}));
  const oracle = () => 100000;
  // fill in the candle opening at 10:00 (after that hour's funding), maker exit in the candle opening at 14:00 (still open at 14:00)
  const maker = fundingCost(0.01, H0, {type: "maker", time: H0 + 4 * HOUR}, f, oracle);
  assert.deepEqual(maker.hours.map(h => h.time), [H0 + HOUR, H0 + 2 * HOUR, H0 + 3 * HOUR, H0 + 4 * HOUR]);
  assert.ok(Math.abs(maker.total - 4 * 0.01 * 100000 * 0.0001) < 1e-9 && maker.total > 0);
  // taker exit at 14:30: 11, 12, 13, 14 charged, 15 not
  const taker = fundingCost(0.01, H0 + 15 * 60000, {type: "taker", time: H0 + 4.5 * HOUR}, f, oracle);
  assert.deepEqual(taker.hours.map(h => h.time), [H0 + HOUR, H0 + 2 * HOUR, H0 + 3 * HOUR, H0 + 4 * HOUR]);
  // a negative rate pays the long
  assert.ok(fundingCost(0.01, H0, {type: "maker", time: H0 + 2 * HOUR}, f.map(x => ({...x, rate: -0.0001})), oracle).total < 0);
});
