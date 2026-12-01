// House bots: 50 accounts trading from the cron job, with no BOT tag in anything the site is sent, kept out of the
// monthly season and its trophies, and counted separately in the admin dashboard. Needs a fresh server with bots on:
//   npx wrangler dev --port 8788 --persist-to <empty dir> --test-scheduled --var HL_API_URL:http://127.0.0.1:8500 \
//     --var JWKS_URL:http://127.0.0.1:8500/jwks --var ADMIN_EMAILS:owner@example.com --var TEST_HOOKS:1 --var BOT_WAKE:all \
//     --var CAL_URL:http://127.0.0.1:8500/cal/week.json --var TRUTH_API_URL:http://127.0.0.1:8500/ts --var TRUMP_FEED_URL:http://127.0.0.1:8500/ts/feed
//   API=http://127.0.0.1:8788 node tests/server/bots.check.mjs
import {BOTS} from "../../worker/bots.js";
const API = process.env.API || 'http://127.0.0.1:8787', MOCK = process.env.MOCK || 'http://127.0.0.1:8500';
let pass = 0, fail = 0;
const ok = (c, l, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${l}${x ? '  ' + x : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tok = async q => (await (await fetch(`${MOCK}/token?${new URLSearchParams(q)}`)).json()).token;
async function call(path, token, body) {
  const h = { 'Content-Type': 'application/json' }; if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: h, body: body && JSON.stringify(body) });
  return { status: r.status, j: await r.json() };
}
const cron = async n => { for (let i = 0; i < n; i++) { await fetch(`${API}/__scheduled?cron=*+*+*+*+*`); await sleep(2500); } };
const names = new Set(BOTS.map(b => b.name));

const R = Math.random().toString(36).slice(2, 6);
const me = await tok({ uid: 'bc-' + R, name: 'Rita Real', email: `rita-${R}@example.com`, verified: '1' });
const owner = await tok({ uid: 'bc-owner-' + R, name: 'Owner', email: 'owner@example.com', verified: '1' });
await call('/api/account', me);
await call('/api/order', me, { coin: 'BTC', side: 'buy', type: 'market', size: 1000, unit: 'usd', leverage: 3 });
await cron(4);
await sleep(21000);                                        // past the leaderboard's 20s cache
let r = await call('/api/leaderboard', me);
const botRows = r.j.rows.filter(x => names.has(x.name));
ok(BOTS.length === 50 && new Set(BOTS.map(b => b.name)).size === 50, '50 bots with different names');
ok(botRows.length === 50, 'all 50 are on the leaderboard', `${botRows.length}`);
ok(r.j.rows.every(x => !('bot' in x)), 'nothing in the leaderboard marks them as bots');
const trading = botRows.filter(x => x.positions > 0).length;
ok(trading >= 5, 'they trade', `${trading} with open positions after 4 minutes`);
const bot = botRows.find(x => x.positions > 0) || botRows[0];
r = await call(`/api/trader/${bot.pid}`, me);
ok(r.status === 200 && !('bot' in r.j) && !('strategy' in r.j) && r.j.positions.length > 0, "a bot's profile looks like anyone's, with its positions and trades");
const f = await call('/api/follow', me, { pid: bot.pid });
ok(f.status === 200 && f.j.following, 'people can follow them');
r = await call('/api/season', me);
ok(r.j.rows.length >= 1 && r.j.rows.every(x => !names.has(x.name)), "they aren't in the monthly season", r.j.rows.map(x => x.name).join(', '));
r = await call('/api/test/season-end', null, {});
r = await call('/api/season', me);
ok(r.j.last && r.j.last.results.length && r.j.last.results.every(x => !names.has(x.name)), "and can't win its trophies", JSON.stringify(r.j.last && r.j.last.results.map(x => x.name)));
r = await call('/api/admin/overview', owner);
ok(r.j.totals.bots === 50 && r.j.users.filter(u => u.bot).length === 50 && r.j.totals.traders === r.j.users.filter(u => !u.bot).length, "the owner's dashboard counts them separately from people",
   `${r.j.totals.traders} people, ${r.j.totals.bots} bots`);
r = await call('/api/calls');
ok((r.j.calls || []).every(c => !names.has(c.name)), "they don't post public calls");
await cron(1);
await sleep(21000);
r = await call('/api/leaderboard', me);
ok(r.j.rows.filter(x => names.has(x.name)).length === 50, 'no duplicates after more minutes');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
