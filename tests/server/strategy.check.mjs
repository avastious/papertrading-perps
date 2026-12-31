// The live PAPER strategy bot (BTC weekend sell-off bounce) on a scripted timeline: signals, simulated orders, fills,
// exits, fees and funding, restarts, downtime, a missing Coinbase candle, stale data, the $250 drawdown pause, and the
// owner-only private page. Needs a fresh server with the stand-in feeds and test hooks:
//   npx wrangler dev --port 8788 --persist-to <empty dir> --var HL_API_URL:http://127.0.0.1:8500 --var JWKS_URL:http://127.0.0.1:8500/jwks \
//     --var ADMIN_EMAILS:owner@example.com --var TEST_HOOKS:1 --var BOTS:off \
//     --var BINANCE_URL:http://127.0.0.1:8500/binance --var COINBASE_URL:http://127.0.0.1:8500/coinbase
//   API=http://127.0.0.1:8788 node tests/server/strategy.check.mjs
const API = process.env.API || 'http://127.0.0.1:8787', MOCK = process.env.MOCK || 'http://127.0.0.1:8500';
let pass = 0, fail = 0;
const ok = (c, l, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${l}${x ? '  ' + x : ''}`); };
const STEP = 900000, HOUR = 3600000, U = s => Date.parse(s + 'Z');
const mock = async (path, body) => (await fetch(MOCK + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) })).json();
const run = async iso => (await fetch(API + '/api/test/strategy-run', { method: 'POST', body: JSON.stringify({ now: U(iso) }) })).json();
const tok = async q => (await (await fetch(`${MOCK}/token?${new URLSearchParams(q)}`)).json()).token;
const owner = await tok({ uid: 'st-owner', name: 'Owner', email: 'owner@example.com', verified: '1' });
const user = await tok({ uid: 'st-user', name: 'Someone' });
const admin = async (body, token = owner) => { const r = await fetch(API + '/api/admin/strategies', { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, j: await r.json() }; };
const trades = async () => (await admin()).j.log;

// ---- the scripted timeline: volume 10 everywhere, weekend spikes of 25, 60, 30 at 10:00 UTC, price 100,000
const start = U('2026-11-20T00:00'), end = U('2026-12-22T00:00');
const spikes = ['2026-12-12', '2026-12-13', '2026-12-19', '2026-12-20'].map(d => U(d + 'T10:00'));
const spot = [], hl = [];
for (let t = start; t < end; t += STEP) {
  const k = spikes.findIndex(s => t >= s && t < s + 3 * STEP);
  const v = k >= 0 ? [25, 60, 30][(t - spikes[k]) / STEP] : 10;
  const close = k >= 0 && t === spikes[k] + 2 * STEP ? 99000 : 100000;      // the spike's last candle closes 1% lower
  spot.push([t, 100000, 100000, close, close, v]);
  hl.push([t, 100000, 100000, 100000, 100000, 1]);
}
const set = (arr, t, k) => { const i = arr.findIndex(x => x[0] === t); arr[i] = [t, ...k]; };
// spike A (Sat 12 Dec): quiet candle 10:45 closes at 99,500 = P; it trades through in the 11:00 candle; exit Q = 100,500 at 15:00, a maker fill
let A = spikes[0];
set(hl, A + 3 * STEP, [100000, 100000, 99500, 99500, 1]); set(hl, A + 4 * STEP, [99500, 99500, 99400, 99600, 1]);
set(hl, A + 3 * STEP + 4 * HOUR, [100000, 100500, 100000, 100500, 1]); set(hl, A + 4 * STEP + 4 * HOUR, [100500, 100600, 100500, 100500, 1]);
// spike C (Sat 19 Dec): fills at 100,000, exits at 70,000: a $300 loss, past the $250 drawdown limit
const C = spikes[2];
set(hl, C + 4 * STEP, [100000, 100000, 99000, 100000, 1]);
set(hl, C + 3 * STEP + 4 * HOUR, [100000, 100000, 70000, 70000, 1]); set(hl, C + 4 * STEP + 4 * HOUR, [70000, 70100, 70000, 70000, 1]);
const coinbase = spot.filter(k => k[0] !== spikes[1] + STEP);              // spike B: Coinbase is missing a candle
const funding = []; for (let t = start; t < end; t += HOUR) funding.push({ time: t, rate: 0.0001 });
await mock('/set', { px: { BTC: 100000 } });
await mock('/wb/scenario', { binance: spot.filter(k => k[0] < U('2026-12-21T00:00')), coinbase, hl, funding });

// ---- before the spike: the first run backfills history and finds nothing
let r = await run('2026-12-12T09:01');
ok(r.ok && r.created === 0 && !r.stale, 'first run backfills and finds no signal', JSON.stringify(r));
let s = (await admin()).j;
ok(s.status.feeds.binance === U('2026-12-12T08:45') && s.status.feeds.hl === U('2026-12-12T08:45') && s.status.hlCandlesSaved > 2000, 'closed candles are saved from all three feeds (Hyperliquid from day one)', `${s.status.hlCandlesSaved} HL candles`);
for (const t of ['10:16', '10:31', '10:46']) await run('2026-12-12T' + t);
ok((await trades()).length === 0, 'no signal while the spike is still running (no future candles)');

// ---- spike A
r = await run('2026-12-12T11:01');
let t = (await trades())[0];
ok(r.created === 1 && t && t.status === 'PLACED' && t.orderPx === 99500 && t.T === A + 4 * STEP, 'the quiet candle closes: a post-only buy at P, the Hyperliquid close of the quiet candle', t && `${t.status} ${t.orderPx}`);
ok(t.spikeStart === A && t.spikeEnd === A + 2 * STEP && Math.abs(t.move + 0.01) < 1e-9 && t.peak === 6 && t.binanceAtT === 100000 && t.bookAtT && t.bookAtT.bestAsk > 99500, 'it logs the spike, move, peak, Binance price and the Hyperliquid book at T');
await run('2026-12-12T11:01'); await run('2026-12-12T11:02');
ok((await trades()).length === 1, 'running again (a restart) never duplicates the order');
await run('2026-12-12T11:16');
t = (await trades())[0];
ok(t.status === 'OPEN' && t.fillTime === A + 4 * STEP && t.size === 0.01005, 'Hyperliquid trades below P x 0.9999: filled', `${t.status} size ${t.size}`);
for (const h of ['12:01', '13:01', '14:01', '15:01']) await run('2026-12-12T' + h);
await run('2026-12-12T15:16');
t = (await trades())[0];
const fees = 0.01005 * 99500 * 0.00015 + 0.01005 * 100500 * 0.00015, fund = 4 * 0.01005 * 100000 * 0.0001;
ok(t.status === 'FILLED' && t.exitType === 'maker' && t.exitPx === 100500 && Math.abs(t.gross - 10.05) < 1e-6, 'exit at X = T + 4h: a maker sell at Q, the close of the candle ending at X', `${t.exitType} ${t.exitPx} gross ${t.gross}`);
ok(Math.abs(t.fees - fees) < 1e-6 && Math.abs(t.funding - fund) < 1e-6 && Math.abs(t.net - (10.05 - fees - fund)) < 1e-6, 'fees on each fill, funding at 12:00-15:00 at the recorded oracle price, three PnLs', `fees ${t.fees.toFixed(4)} funding ${t.funding.toFixed(4)} net ${t.net.toFixed(4)}`);
ok(t.bookAtX && t.binanceAtX === 100000 && t.replay && t.replay.status === 'FILLED', 'it logs the book and Binance price at X, and the replay result beside it');
s = (await admin()).j;
const kinds = s.alerts.map(a => a.kind);
ok(['signal', 'fill', 'exit'].every(k => kinds.includes(k)), 'alerts for the signal, the fill and the exit', kinds.join(','));
ok(s.leaderboard.length === 1 && s.leaderboard[0].filled === 1 && s.leaderboard[0].sampleTooSmall, 'the private leaderboard shows the bot, with "sample too small" under 50 trades');

// ---- spike B: the server was down through its 30-minute window
r = await run('2026-12-13T11:46');
t = (await trades()).find(x => x.spikeStart === spikes[1]);
ok(t && t.status === 'SKIPPED_DOWNTIME', 'a signal whose 30-minute window passed during downtime is skipped, never entered', t && t.status);
ok(t && t.notes.some(n => /coinbase candle missing: binance alone/.test(n)), 'the missing Coinbase candle is logged (Binance alone)');

// ---- spike C: a $300 loss trips the $250 drawdown rule
await run('2026-12-19T09:01'); await run('2026-12-19T11:01'); await run('2026-12-19T11:16');
await mock('/set', { px: { BTC: 70000 } });                               // the stand-in book follows the crash
for (const h of ['15:01', '15:16']) await run('2026-12-19T' + h);
await mock('/set', { px: { BTC: 100000 } });
t = (await trades()).find(x => x.spikeStart === C);
s = (await admin()).j;
ok(t && t.status === 'FILLED' && t.gross < -290 && s.status.paused && /drawdown/.test(s.status.pauseReason), 'a loss past $250 of drawdown pauses new entries', t && `${t.gross.toFixed(2)} paused ${s.status.paused}`);
ok(s.alerts.some(a => a.kind === 'paused'), 'and alerts the owner');
await run('2026-12-20T11:01');
t = (await trades()).find(x => x.spikeStart === spikes[3]);
ok(t && t.status === 'SKIPPED_PAUSED', 'while paused, a new signal is logged but not traded', t && t.status);
r = await admin({ action: 'resume' });
ok(r.status === 200 && !r.j.status.paused, 'only the owner resumes it');

// ---- stale data: Binance stops
r = await run('2026-12-21T00:31');
s = (await admin()).j;
ok(r.stale && s.status.stale && s.alerts.some(a => a.kind === 'data' && /Binance/.test(a.msg)), 'stale Binance data: no new trades, and an alert', JSON.stringify(s.status.stale));
ok(!s.status.paused && s.alerts.filter(a => a.kind === 'paused').length === 1, "a resume sticks while the drawdown doesn't get any deeper");

// ---- privacy: owner-only, and nothing on the public leaderboard
ok((await admin(null, user)).status === 403, 'nobody but the owner can see the strategy page');
const lb = await (await fetch(API + '/api/leaderboard')).json();
ok(!JSON.stringify(lb).includes('weekend') && !(lb.rows || []).some(x => /bounce|strategy/i.test(x.name)), 'the bot is not on the public leaderboard');
s = (await admin()).j;
ok(s.weekly.length >= 2 && s.monthly.length === 1 && s.monthly[0].filled === 2 && s.monthly[0].replayNet != null, 'weekly and monthly summaries, with the replay beside the live result');
ok(s.alerts.some(a => a.kind === 'summary' && /Weekly summary, week of 2026-12-07: 2 signals, 1 filled/.test(a.msg)), 'a weekly summary is sent when the week ends', (s.alerts.find(a => a.kind === 'summary') || {}).msg);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
