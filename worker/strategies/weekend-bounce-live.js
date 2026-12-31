// Live PAPER mode for the BTC weekend sell-off bounce (worker/strategies/weekend-bounce.js holds every rule).
//
// Runs inside the Exchange Durable Object on the every-minute cron. It reads public data only (Binance and Coinbase
// spot candles, Hyperliquid's public info endpoint) and simulates its orders: there is no order, key, wallet or
// signature code anywhere in it, and it never moves to real money. Its trades live in its own tables (wb_*), apart
// from accounts, so they never reach the public leaderboard, seasons or the admin dashboard's people counts. Its
// results are on the owner-only private strategy page (/api/admin/strategies).
//
// Each minute: save any newly closed 15-minute candles (backfilling after downtime), check the feeds are fresh,
// look for new signals, place, fill, exit and log simulated orders with the shared module, charge funding, check the
// review rules, and alert the owner (strategy page, plus email when email is set up).
import {CONFIG, STEP, HOUR, DAY, multiples, findSignals, simulate, summarize, etString, etParts} from "./weekend-bounce.js";

export const WB = {id: "weekend-bounce", name: "BTC weekend sell-off bounce", coin: "BTC"};
const LATE_MS = 10 * 60000;        // keep retrying a late Binance or Hyperliquid candle this long after its close
const COINBASE_WAIT_MS = 5 * 60000; // then wait this long for Coinbase before using Binance alone
const FIRST_SPOT_DAYS = 16;        // first run: spot history for the 14-day baselines
const SCAN_MAX_MS = 7 * DAY;       // never scan further back than this
const ACTIVE = new Set(["PLACED", "OPEN"]);

export function setupWeekendBounce(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS wb_candles (src TEXT NOT NULL, t INTEGER NOT NULL, o REAL, h REAL, l REAL, c REAL, v REAL, PRIMARY KEY (src, t))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS wb_trades (id TEXT PRIMARY KEY, t_signal INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)`);
  sql.exec("CREATE INDEX IF NOT EXISTS wb_trades_t ON wb_trades(t_signal)");
  sql.exec(`CREATE TABLE IF NOT EXISTS wb_funding (time INTEGER PRIMARY KEY, rate REAL, oracle REAL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS wb_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, msg TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0)`);
}

const money = x => (x < 0 ? "-$" : "+$") + Math.abs(x).toFixed(2);

export const weekendBounceMethods = {
  wbOn() { return String(this.env.STRATEGIES || "on").toLowerCase() !== "off"; },
  wbState() { return {anchor: null, lastRun: 0, paused: false, pauseReason: null, stale: null, startedAt: null, ...this.setting("wb_state", {})}; },
  wbSave(st) { this.putSetting("wb_state", st); },
  wbAlert(kind, msg) {
    this.sql.exec("INSERT INTO wb_alerts (at, kind, msg) VALUES (?, ?, ?)", this.wbNow, kind, String(msg).slice(0, 600));
    this.sql.exec("DELETE FROM wb_alerts WHERE id NOT IN (SELECT id FROM wb_alerts ORDER BY id DESC LIMIT 500)");
    console.log("strategy alert", kind, msg);
    this.wbEmail(kind, msg).catch(e => console.error("strategy email", e.message));
  },
  async wbEmail(kind, msg) {
    const to = String(this.env.ADMIN_EMAILS || "").split(",").map(s => s.trim()).filter(Boolean);
    if (!this.mailer || !to.length || this.env.TEST_HOOKS === "1") return;
    const hour = Math.floor(Date.now() / 3600000), cap = +(this.env.MAIL_HOURLY_LIMIT || 60);
    if (!this.mailHour || this.mailHour.hour !== hour) this.mailHour = {hour, n: 0};
    if (this.mailHour.n >= cap) return;
    const {alertEmail} = await import("../mailer.js");
    for (const addr of to) { await this.mailer.send({to: addr, ...alertEmail(`Strategy bot: ${kind}`, msg)}); this.mailHour.n++; }
  },

  // ---------------------------------------------------------------- data
  wbCandles(src, from = 0) {
    return this.sql.exec("SELECT t, o, h, l, c, v FROM wb_candles WHERE src = ? AND t >= ? ORDER BY t", src, from).toArray().map(r => [r.t, r.o, r.h, r.l, r.c, r.v]);
  },
  wbLast(src) { const r = this.sql.exec("SELECT MAX(t) AS t FROM wb_candles WHERE src = ?", src).one(); return r.t ?? null; },
  wbStore(src, rows) {
    for (const k of rows) this.sql.exec("INSERT OR REPLACE INTO wb_candles (src, t, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?)", src, k[0], k[1], k[2], k[3], k[4], k[5]);
    return rows.length;
  },
  async wbGet(url, init) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(url, {...init, signal: ctl.signal, headers: {"User-Agent": "Aureous-paper-bot/1.0", ...(init && init.headers)}});
      if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
      return await r.json();
    } finally { clearTimeout(timer); }
  },
  wbHl(body) { return this.wbGet((this.env.HL_API_URL || "https://api.hyperliquid.xyz").replace(/\/$/, "") + "/info", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)}); },
  // fetch closed candles newer than what's saved (or the first-run history), a few pages a run
  async wbFetch(src, now) {
    const last = this.wbLast(src), closedTo = Math.floor(now / STEP) * STEP;      // candles must close by now
    let since = last !== null ? last + STEP : src === "hl" ? closedTo - 5000 * STEP : closedTo - FIRST_SPOT_DAYS * DAY;
    if (last !== null) since = Math.min(since, closedTo - 2 * STEP);             // re-read the last two: late revisions
    let saved = 0;
    if (src === "binance") {
      const base = (this.env.BINANCE_URL || "https://data-api.binance.vision").replace(/\/$/, "");
      for (let page = 0; page < 4 && since < closedTo; page++) {
        const k = await this.wbGet(`${base}/api/v3/klines?symbol=BTCUSDT&interval=15m&startTime=${since}&limit=1000`);
        const rows = k.map(x => [x[0], +x[1], +x[2], +x[3], +x[4], +x[5]]).filter(r => r[0] + STEP <= closedTo);
        saved += this.wbStore(src, rows);
        if (k.length < 1000) break;
        since = k[k.length - 1][0] + STEP;
      }
    } else if (src === "coinbase") {
      const base = (this.env.COINBASE_URL || "https://api.exchange.coinbase.com").replace(/\/$/, "");
      for (let page = 0; page < 8 && since < closedTo; page++) {
        const stop = Math.min(closedTo, since + 300 * STEP);
        const iso = ms => new Date(ms).toISOString();
        const k = await this.wbGet(`${base}/products/BTC-USD/candles?granularity=900&start=${iso(since)}&end=${iso(stop - 1)}`);
        saved += this.wbStore(src, k.map(x => [x[0] * 1000, +x[3], +x[2], +x[1], +x[4], +x[5]]).filter(r => r[0] >= since && r[0] + STEP <= closedTo));
        since = stop;
      }
    } else {
      const k = await this.wbHl({type: "candleSnapshot", req: {coin: "BTC", interval: "15m", startTime: since, endTime: now}});
      saved += this.wbStore(src, k.map(x => [+x.t, +x.o, +x.h, +x.l, +x.c, +x.v]).filter(r => r[0] + STEP <= closedTo));
    }
    return saved;
  },
  async wbFunding(now) {
    const last = this.sql.exec("SELECT MAX(time) AS t FROM wb_funding").one().t;
    let since = last != null ? last + 1 : now - 3 * DAY;
    for (let page = 0; page < 5; page++) {
      const rows = await this.wbHl({type: "fundingHistory", coin: "BTC", startTime: since});
      for (const r of rows) this.sql.exec("INSERT INTO wb_funding (time, rate) VALUES (?, ?) ON CONFLICT(time) DO UPDATE SET rate = excluded.rate", +r.time, +r.fundingRate);
      if (rows.length < 500) break;
      since = +rows[rows.length - 1].time + 1;
    }
    // the oracle price at each funding hour, recorded live (funding history doesn't carry it)
    const hourMs = Math.floor(now / HOUR) * HOUR;
    if (now - hourMs < 5 * 60000 && !this.sql.exec("SELECT 1 FROM wb_funding WHERE time BETWEEN ? AND ? AND oracle IS NOT NULL", hourMs - 60000, hourMs + 60000).toArray().length) {
      const ctx = await this.wbMarket();
      if (ctx.oracle) this.sql.exec("INSERT INTO wb_funding (time, oracle) VALUES (?, ?) ON CONFLICT(time) DO UPDATE SET oracle = excluded.oracle", hourMs, ctx.oracle);
    }
  },
  async wbMarket() {
    const [meta, ctxs] = await this.client.metaAndCtxs();
    const i = meta.universe.findIndex(u => u.name === "BTC");
    return {szDecimals: meta.universe[i].szDecimals, oracle: +ctxs[i].oraclePx, mark: +ctxs[i].markPx};
  },
  async wbBook() {
    const b = await this.wbHl({type: "l2Book", coin: "BTC"});
    return {bestBid: b.levels[0][0] ? +b.levels[0][0].px : null, bestAsk: b.levels[1][0] ? +b.levels[1][0].px : null, at: this.wbNow};
  },

  // ---------------------------------------------------------------- the minute
  async wbTick(now = Date.now()) {
    if (!this.wbOn()) return {off: true};
    if (this.wbBusy) return {busy: true};
    this.wbBusy = true; this.wbNow = now;
    try { return await this.wbRun(now); }
    finally { this.wbBusy = false; }
  },
  async wbRun(now) {
    const st = this.wbState();
    if (!st.startedAt) st.startedAt = now;
    const q = Math.floor(now / STEP) * STEP - STEP;            // the latest candle that has closed
    const age = now - (q + STEP);
    const errors = [];
    for (const src of ["binance", "hl", "coinbase"]) {
      try { await this.wbFetch(src, now); } catch (e) { errors.push(`${src}: ${e.message}`); }
    }
    try { await this.wbFunding(now); } catch (e) { errors.push(`funding: ${e.message}`); }
    const lastB = this.wbLast("binance"), lastH = this.wbLast("hl"), lastC = this.wbLast("coinbase");
    const missing = [lastB === null || lastB < q ? "Binance" : null, lastH === null || lastH < q ? "Hyperliquid" : null].filter(Boolean);
    // how long the first missing candle has been closed (the feed is behind from there)
    const behind = last => last === null ? Infinity : last >= q ? 0 : now - (last + 2 * STEP);
    // stale: a Binance or Hyperliquid candle still missing after the retry window -> no new trades, one alert per incident
    const stale = missing.length > 0 && Math.max(behind(lastB), behind(lastH)) >= LATE_MS;
    if (stale && !st.stale) { st.stale = {since: now, what: missing.join(" and ")}; this.wbAlert("data", `${missing.join(" and ")} data is stale or missing (latest closed candle ${etString(q)} ET). No new trades until it's back.${errors.length ? " Errors: " + errors.join("; ") : ""}`); }
    else if (!stale && st.stale && !missing.length) { this.wbAlert("data", `Data is back (${st.stale.what} had been stale since ${etString(st.stale.since)} ET).`); st.stale = null; }
    let szDecimals = st.szDecimals;
    try { szDecimals = (await this.wbMarket()).szDecimals; st.szDecimals = szDecimals; } catch (e) { errors.push(`meta: ${e.message}`); }

    // ---- signals
    const waitingCoinbase = lastC === null || (lastC < q && age < COINBASE_WAIT_MS);
    const scanTo = Math.min(lastB ?? 0, waitingCoinbase ? q - STEP : q);
    let created = 0;
    if (lastB !== null && szDecimals != null) {
      const spot = this.wbCandles("binance", (st.anchor ?? scanTo) - 15 * DAY), cb = this.wbCandles("coinbase", (st.anchor ?? scanTo) - 15 * DAY);
      if (st.anchor === null) st.anchor = this.wbFirstAnchor(spot, cb, scanTo);
      const from = Math.max(st.anchor, scanTo - SCAN_MAX_MS);
      if (from <= scanTo) {
        const rows = multiples(spot, cb, from, scanTo);
        const {spikes, pending} = findSignals(rows);
        for (const s of spikes) if (s.signal) created += await this.wbOpen(s, now, st, szDecimals);
        if (spikes.length) st.anchor = spikes[spikes.length - 1].quiet + STEP;
        if (!pending) { const calm = [...rows].reverse().find(r => r.multiple < CONFIG.spikeMultiple); if (calm && calm.t >= st.anchor) st.anchor = calm.t; }
      }
    }
    // ---- orders and positions
    const changed = await this.wbManage(now, szDecimals);
    // ---- review rule: pause new entries at $250 paper drawdown (never resumes by itself)
    const sum = summarize(this.wbTrades().map(t => t.sim || {status: "x"}).filter(t => t.status === "FILLED"), "net");
    // after the owner resumes, it pauses again only if the drawdown gets deeper than it was at the resume
    if (!st.paused && sum.maxDrawdown <= -CONFIG.drawdownPause && (st.resumedAtDrawdown == null || sum.maxDrawdown < st.resumedAtDrawdown - 1e-9)) {
      st.paused = true; st.pauseReason = `paper drawdown reached ${money(sum.maxDrawdown)}`;
      this.wbAlert("paused", `New entries paused: paper drawdown reached ${money(sum.maxDrawdown)} (limit $${CONFIG.drawdownPause}). Open trades still run to their exits. Resume from the strategy page when you choose.`);
    }
    this.wbSummaries(now, st);
    if (errors.length && !stale) console.error("strategy", errors.join("; "));
    st.lastRun = now; st.lastErrors = errors;
    this.wbSave(st);
    return {created, changed, stale: !!stale, errors, anchor: st.anchor};
  },
  // weekly (Monday, ET) and monthly summaries, sent as alerts when a week or month ends
  wbSummaries(now, st) {
    const trades = this.wbTrades(); if (!trades.length) return;
    for (const kind of ["week", "month"]) {
      const rows = this.wbPeriods(trades, kind), p = etParts(now);
      const d = new Date(p.date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const current = kind === "month" ? p.date.slice(0, 7) : "week of " + d.toISOString().slice(0, 10);
      const key = kind === "month" ? "lastMonthly" : "lastWeekly";
      if (st[key] === undefined) { st[key] = current; continue; }            // first run: start counting from now
      if (st[key] === current) continue;
      const done = rows.find(r => r.period === st[key]);
      st[key] = current;
      if (!done) continue;
      const all = summarize(trades.map(t => t.sim).filter(Boolean), "net");
      this.wbAlert("summary", `${kind === "month" ? "Monthly" : "Weekly"} summary, ${done.period}: ${done.signals} signals, ${done.filled} filled, ${done.missed} missed, ${done.skipped} skipped. ` +
        `After fees and funding ${money(done.net)} (gross ${money(done.gross)}, after fees ${money(done.afterFees)}; replay ${done.replayNet == null ? "n/a" : money(done.replayNet)}). ` +
        `Since the start: ${all.filled} filled trades, ${money(all.total)}, drawdown ${money(all.maxDrawdown)}${all.sampleTooSmall ? ", sample too small" : `, average ${money(all.meanPerTrade)} a trade (95% CI ${money(all.ci95[0])} to ${money(all.ci95[1])})`}.`);
    }
  },
  // first run: start scanning at a calm candle (multiple below 2) a couple of days back, so no spike is cut in half
  wbFirstAnchor(spot, cb, scanTo) {
    const from = scanTo - 2 * DAY;
    const rows = multiples(spot, cb, from, scanTo);
    const calm = rows.find(r => r.multiple < CONFIG.spikeMultiple);
    return calm ? calm.t : from;
  },
  wbTrades() {
    return this.sql.exec("SELECT data FROM wb_trades ORDER BY t_signal").toArray().map(r => JSON.parse(r.data));
  },
  wbPut(t) {
    this.sql.exec("INSERT INTO wb_trades (id, t_signal, status, data, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data, updated = excluded.updated",
                  t.id, t.T, t.status, JSON.stringify(t), this.wbNow);
  },
  // a new signal: place the simulated post-only buy, or log why not (never twice for one spike)
  async wbOpen(s, now, st, szDecimals) {
    const id = String(s.start);
    if (this.sql.exec("SELECT 1 FROM wb_trades WHERE id = ?", id).toArray().length) return 0;
    const B = new Map(this.wbCandles("binance", s.start - DAY).map(c => [c[0], c]));
    const trade = {id, bot: WB.id, spikeStart: s.start, spikeTrigger: s.trigger, spikeEnd: s.last, quiet: s.quiet, peak: s.peak, move: s.move,
                   T: s.T, X: s.T + CONFIG.holdMs, binanceAtT: B.get(s.quiet) ? B.get(s.quiet)[4] : null, notes: [...s.notes], detectedAt: now, status: null};
    const late = now >= s.T + CONFIG.entryWindowMs;
    const hlQuiet = this.sql.exec("SELECT c FROM wb_candles WHERE src = 'hl' AND t = ?", s.quiet).toArray()[0];
    if (late) trade.status = "SKIPPED_DOWNTIME";
    else if (st.paused) trade.status = "SKIPPED_PAUSED";
    else if (st.stale || !hlQuiet) trade.status = "SKIPPED_STALE";
    if (trade.status) {
      trade.sim = {status: trade.status};
      this.wbPut(trade);
      this.wbAlert("signal", `Signal at ${etString(s.T)} ET (move ${(s.move * 100).toFixed(2)}%, peak multiple ${s.peak.toFixed(1)}) not traded: ${trade.status.replace("SKIPPED_", "skipped, ").toLowerCase()}.`);
      return 1;
    }
    try { trade.bookAtT = await this.wbBook(); } catch (e) { trade.notes.push(`book at T unavailable: ${e.message}`); }
    if (now >= s.T + STEP) trade.notes.push(`placed ${Math.round((now - s.T) / 60000)} minutes after T (late data)`);
    trade.status = "PLACED";
    this.wbPut(trade);
    await this.wbStep(trade, szDecimals);
    this.wbAlert("signal", `Signal at ${etString(s.T)} ET: weekend sell-off of ${(s.move * 100).toFixed(2)}%, peak multiple ${s.peak.toFixed(1)}. Paper buy of $${CONFIG.notional} placed at ${trade.orderPx} (post-only, 30 minutes).${trade.crossed ? ` P ${trade.crossed.P} would have crossed the book, so it uses the best bid ${trade.orderPx}.` : ""}`);
    return 1;
  },
  async wbManage(now, szDecimals) {
    let changed = 0;
    for (const t of this.wbTrades()) {
      if (!ACTIVE.has(t.status)) continue;
      // live book snapshots for the exit: at X (crossing check) and at X + 30m (taker price)
      if (now >= t.X && !t.bookAtX && now - t.X < 10 * 60000) { try { t.bookAtX = await this.wbBook(); } catch (e) { t.notes.push(`book at X unavailable: ${e.message}`); } }
      if (now >= t.X + CONFIG.exitWindowMs && !t.bookAtTaker && now - (t.X + CONFIG.exitWindowMs) < 3 * 60000) { try { t.bookAtTaker = await this.wbBook(); } catch {} }
      const before = t.status;
      await this.wbStep(t, szDecimals);
      if (t.status !== before) changed++;
    }
    return changed;
  },
  // run the shared module on the saved Hyperliquid candles and record the result and every log field
  async wbStep(t, szDecimals) {
    const H = new Map(this.wbCandles("hl", t.quiet - HOUR).map(c => [c[0], c]));
    const B = new Map(this.wbCandles("binance", t.X - HOUR).map(c => [c[0], c]));
    const fund = this.sql.exec("SELECT time, rate, oracle FROM wb_funding WHERE time >= ? AND time <= ?", t.T - HOUR, t.X + 2 * HOUR).toArray();
    const oracle = time => { const f = fund.find(x => x.time === time && x.oracle != null); if (f) return f.oracle; const c = H.get(time - STEP); return c ? c[4] : null; };
    const book = t.bookAtT ? {bestBid: t.bookAtT.bestBid, bestAsk: t.bookAtT.bestAsk,
      atX: t.bookAtX ? {bestBid: t.bookAtX.bestBid, bestAsk: t.bookAtX.bestAsk, takerBid: t.bookAtTaker ? t.bookAtTaker.bestBid : null} : null} : null;
    const r = simulate({quiet: t.quiet, T: t.T}, H, {szDecimals, book, funding: fund.filter(f => f.rate != null), oracle});
    const replay = simulate({quiet: t.quiet, T: t.T}, H, {szDecimals, funding: fund.filter(f => f.rate != null), oracle});   // the same trade with replay rules (no live book)
    const was = t.status;
    t.sim = r; t.P = r.P; t.orderPx = r.orderPx; t.size = r.size; t.crossed = r.crossedAt || null;
    t.binanceAtX = B.get(t.X - STEP) ? B.get(t.X - STEP)[4] : null;
    if (r.status === "PENDING") t.status = "PLACED";
    else if (r.status === "OPEN") t.status = "OPEN";
    else if (r.status === "MISSED" || r.status === "FILLED") t.status = r.status;
    if (replay.status === "FILLED" || replay.status === "MISSED") t.replay = {status: replay.status, net: replay.net ?? null, gross: replay.gross ?? null};
    if (t.status !== was) {
      t.statusAt = this.wbNow;
      if (t.status === "OPEN") this.wbAlert("fill", `Paper buy filled: ${t.size} BTC at ${t.orderPx} (signal ${etString(t.T)} ET). Exit at ${etString(t.X)} ET.`);
      if (t.status === "MISSED") this.wbAlert("miss", `Paper buy MISSED: Hyperliquid didn't trade below ${(t.orderPx * CONFIG.entryThrough).toFixed(1)} within 30 minutes of ${etString(t.T)} ET. Cancelled, not chased.${r.idealGross != null ? ` It would have made ${money(r.idealGross)}.` : ""}`);
      if (t.status === "FILLED") {
        if (was === "PLACED") this.wbAlert("fill", `Paper buy filled: ${t.size} BTC at ${t.orderPx} (signal ${etString(t.T)} ET).`);
        this.wbAlert("exit", `Exit (${r.exitType}) at ${r.exitPx}: gross ${money(r.gross)}, after fees ${money(r.afterFees)}, after fees and funding ${money(r.net)} (signal ${etString(t.T)} ET).`);
      }
    }
    this.wbPut(t);
  },

  // ---------------------------------------------------------------- the owner's private page
  wbReport(trades) {
    const closed = trades.filter(t => t.sim && (t.sim.status === "FILLED" || t.sim.status === "MISSED")).map(t => t.sim);
    const all = trades.map(t => t.sim).filter(Boolean);
    const pnl = k => summarize(all, k);
    return {gross: pnl("gross"), afterFees: pnl("afterFees"), net: pnl("net"), closed: closed.length};
  },
  wbPeriods(trades, kind) {
    const key = t => { const p = etParts(t.T); if (kind === "month") return p.date.slice(0, 7);
      const d = new Date(p.date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return "week of " + d.toISOString().slice(0, 10); };
    const groups = new Map();
    for (const t of trades) { if (!t.sim) continue; const k = key(t); (groups.get(k) || groups.set(k, []).get(k)).push(t); }
    return [...groups.entries()].map(([period, g]) => {
      const sims = g.map(t => t.sim), n = summarize(sims, "net");
      const replay = g.map(t => t.replay ? {...t.sim, status: t.replay.status, net: t.replay.net ?? 0, gross: t.replay.gross ?? 0, exitTime: t.sim.exitTime} : null).filter(Boolean);
      return {period, signals: g.length, filled: n.filled, missed: n.missed, skipped: g.filter(t => String(t.status).startsWith("SKIPPED")).length,
              winRate: n.winRate, avgWin: n.avgWin, avgLoss: n.avgLoss, gross: summarize(sims, "gross").total, afterFees: summarize(sims, "afterFees").total,
              net: n.total, drawdown: n.maxDrawdown, withoutBest5: n.withoutBest5, replayNet: replay.length ? summarize(replay, "net").total : null};
    }).sort((a, b) => a.period < b.period ? 1 : -1);
  },
  wbStatus() {
    const st = this.wbState(), trades = this.wbTrades(), rep = this.wbReport(trades);
    const last = src => this.wbLast(src);
    return {bot: WB, on: this.wbOn(), paused: st.paused, pauseReason: st.pauseReason, stale: st.stale, lastRun: st.lastRun, startedAt: st.startedAt,
            lastErrors: st.lastErrors || [], feeds: {binance: last("binance"), coinbase: last("coinbase"), hl: last("hl")},
            hlCandlesSaved: this.sql.exec("SELECT COUNT(*) AS n FROM wb_candles WHERE src = 'hl'").one().n, config: CONFIG, report: rep};
  },
  wbLeaderboard() {
    const s = this.wbStatus(), n = s.report.net;
    return [{id: WB.id, name: WB.name, coin: WB.coin, status: !s.on ? "off" : s.paused ? "paused" : s.stale ? "data stale" : "running",
             signals: n.signals, filled: n.filled, missed: n.missed, winRate: n.winRate, net: n.total, gross: s.report.gross.total, afterFees: s.report.afterFees.total,
             drawdown: n.maxDrawdown, sampleTooSmall: n.sampleTooSmall}];
  },
  strategiesAdmin() {
    const trades = this.wbTrades();
    const st = this.wbStatus();
    const alerts = this.sql.exec("SELECT id, at, kind, msg, seen FROM wb_alerts ORDER BY id DESC LIMIT 100").toArray();
    const log = trades.slice().reverse().map(t => ({id: t.id, status: t.status, spikeStart: t.spikeStart, spikeEnd: t.spikeEnd, peak: t.peak, move: t.move, T: t.T, X: t.X,
      P: t.P ?? null, orderPx: t.orderPx ?? null, crossed: t.crossed, bookAtT: t.bookAtT || null, bookAtX: t.bookAtX || null, binanceAtT: t.binanceAtT, binanceAtX: t.binanceAtX ?? null,
      fillTime: t.sim && t.sim.fillTime || null, exitPx: t.sim && t.sim.exitPx || null, exitType: t.sim && t.sim.exitType || null, exitTime: t.sim && t.sim.exitTime || null,
      size: t.size ?? null, fees: t.sim && t.sim.fees, funding: t.sim && t.sim.funding, gross: t.sim && t.sim.gross, afterFees: t.sim && t.sim.afterFees, net: t.sim && t.sim.net,
      ideal: t.sim && t.sim.idealGross, replay: t.replay || null, notes: t.notes || []}));
    return {ok: true, leaderboard: this.wbLeaderboard(), status: st, weekly: this.wbPeriods(trades, "week"), monthly: this.wbPeriods(trades, "month"), log, alerts};
  },
  strategiesAction(body) {
    const st = this.wbState();
    if (body.action === "resume") {
      if (!st.paused) return {ok: false, status: 400, error: "The bot isn't paused."};
      st.paused = false; st.pauseReason = null; this.wbNow = Date.now();
      st.resumedAtDrawdown = summarize(this.wbTrades().map(t => t.sim).filter(t => t && t.status === "FILLED"), "net").maxDrawdown;
      this.wbSave(st);
      this.wbAlert("resumed", `New entries resumed by the owner at a drawdown of ${money(st.resumedAtDrawdown)}. It pauses again if the drawdown gets deeper.`);
      return {...this.strategiesAdmin(), messages: ["New entries resumed."]};
    }
    if (body.action === "seen") { this.sql.exec("UPDATE wb_alerts SET seen = 1 WHERE seen = 0"); return {...this.strategiesAdmin(), messages: ["Alerts marked as read."]}; }
    return {ok: false, status: 400, error: "Unknown action."};
  },
};
