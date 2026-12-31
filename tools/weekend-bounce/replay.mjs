// Replay tests for the weekend-bounce strategy, using the SAME module as the live bot.
//   python3 tools/weekend-bounce/fetch_data.py      (downloads candles into tools/weekend-bounce/.cache/)
//   node tools/weekend-bounce/replay.mjs [A|B|both] [--trades]
// Test A: Binance prices for signals AND fills, no costs. Test B: Hyperliquid prices, no costs.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {multiples, findSignals, simulate, summarize, etString, etParts, STEP, DAY} from "../../worker/strategies/weekend-bounce.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), ".cache");
const load = f => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const ms = s => Date.parse(s.endsWith("Z") ? s : s + "Z");
const which = (process.argv[2] || "both").toUpperCase(), showTrades = process.argv.includes("--trades");
const binance = load("binance_15m.json"), coinbase = load("coinbase_15m.json");

export function runSignals(fromIso, toIso) {
  const from = ms("2023-12-29T00:00"), to = binance[binance.length - 1][0];   // first day with 14 full days of history
  const rows = multiples(binance, coinbase, from, to);
  const {signals, pending} = findSignals(rows);
  return {signals: signals.filter(s => s.T >= ms(fromIso) && s.T <= ms(toIso)), pending, rows};
}
const money = x => (x < 0 ? "-$" : "+$") + Math.abs(x).toFixed(2);

if (which === "A" || which === "BOTH") {
  const {signals, pending} = runSignals("2024-01-01T05:00", "2026-12-31T14:45");
  const B = new Map(binance.map(c => [c[0], c]));
  const trades = signals.map(s => ({...s, ...simulate(s, B, {szDecimals: null})}));
  const s = summarize(trades, "gross");
  const filled = trades.filter(t => t.status === "FILLED"), missed = trades.filter(t => t.status === "MISSED"), other = trades.filter(t => !["FILLED", "MISSED"].includes(t.status));
  console.log("TEST A (Binance prices for signals and fills, no costs)");
  console.log(`  signals ${trades.length} | filled ${filled.length} | missed ${missed.length}${other.length ? " | other " + other.map(t => t.status).join(",") : ""} | win rate ${(s.winRate * 100).toFixed(1)}%`);
  console.log(`  total PnL ${money(s.total)} | max drawdown ${money(s.maxDrawdown)}`);
  for (const y of ["2024", "2025", "2026"]) {
    const g = filled.filter(t => etParts(t.T).date.startsWith(y));
    console.log(`  ${y}: ${g.length} filled, ${money(g.reduce((a, t) => a + t.gross, 0))}`);
  }
  console.log("  expected: 168 signals, 156 filled, 12 missed, 55.1% | +$283 | -$126 | 2024: 41, -$39 | 2025: 49, +$163 | 2026: 66, +$159");
  if (pending) console.log("  a spike is still running at the end of the data:", etString(pending.start), "ET");
  if (showTrades) for (const t of trades) console.log(`  ${etString(t.T)} ET  ${t.status.padEnd(7)} P ${t.P}  ${t.status === "FILLED" ? money(t.gross) + " " + t.exitType : t.status === "MISSED" ? "(would have made " + (t.idealGross == null ? "?" : money(t.idealGross)) + ")" : ""}  move ${(t.move * 100).toFixed(2)}% peak ${t.peak.toFixed(2)}`);
  fs.writeFileSync(path.join(dir, "testA_trades.json"), JSON.stringify(trades, null, 1));
}

if (which === "B" || which === "BOTH") {
  const hl = load("hl_15m.json"), meta = load("hl_meta.json");
  const H = new Map(hl.map(c => [c[0], c]));
  const {signals} = runSignals("2026-11-01T00:00", "2026-12-31T14:45");
  const expected = [["11-14 15:00", -23.99], ["11-14 23:15", -15.76], ["11-15 10:00", -0.49], ["11-15 11:00", 3.07], ["11-21 11:00", 7.21], ["11-22 08:00", 6.81],
    ["11-28 02:30", -7.93], ["11-29 03:45", 0.60], ["11-29 17:30", 10.38], ["12-05 21:00", 9.92], ["12-06 13:45", -5.09], ["12-06 18:45", "MISSED"], ["12-06 20:45", 30.55],
    ["12-20 09:30", 6.27], ["12-27 09:15", 8.05], ["12-27 16:45", -12.71], ["12-27 22:00", -2.49]];
  console.log(`\nTEST B (Hyperliquid prices, no costs; HL candles from ${etString(hl[0][0])} ET, szDecimals ${meta.szDecimals})`);
  const got = new Map(signals.map(s => [etString(s.T).slice(5), {...s, ...simulate(s, H, {szDecimals: meta.szDecimals})}]));
  let ok = 0, checked = 0;
  for (const [k, want] of expected) {
    const t = got.get(k);
    const T = ms(`2026-${k.replace(" ", "T")}`);
    if (!t) { console.log(`  ${k}  expected ${want}  GOT NO SIGNAL`); checked++; continue; }
    const covered = H.has(t.quiet);
    const have = t.status === "FILLED" ? t.gross : t.status;
    const match = typeof want === "string" ? have === want : typeof have === "number" && Math.abs(have - want) <= 0.10;
    if (!covered || t.status === "NO_PRICE") { console.log(`  ${k}  expected ${want}  (out of HL range, not checked)`); continue; }
    checked++; if (match) ok++;
    console.log(`  ${k}  expected ${typeof want === "number" ? want.toFixed(2) : want}  got ${typeof have === "number" ? have.toFixed(2) : have}  ${match ? "ok" : "MISMATCH"}${t.status === "FILLED" ? `  (buy ${t.orderPx}, size ${t.size}, exit ${t.exitPx} ${t.exitType})` : ""}`);
  }
  for (const [k, t] of got) if (!expected.some(e => e[0] === k) && etParts(t.T).date >= "2026-11-14") console.log(`  ${k}  NOT EXPECTED but signalled: ${t.status} ${t.gross != null ? t.gross.toFixed(2) : ""}`);
  console.log(`  ${ok} of ${checked} checked trades match`);
}
