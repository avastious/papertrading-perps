// Aureous bots: 50 house accounts that trade on real Hyperliquid prices with simple strategies. They live in
// the same database as everyone else and use the same engine, fees, funding and liquidation rules. They don't carry
// a BOT tag; instead the site says plainly that some accounts are bots run by Aureous (About page and leaderboard).
// They are kept out of the monthly season and its trophies, clans, calls and the admin dashboard's counts of people.
//
// Each minute (the cron job) every bot "wakes up" with probability `wake`, looks at one of its markets and may open,
// close or flip a position. Bots that blow up reset themselves to $10,000 (their profile shows the reset count, the
// same as anyone else's). BOTS=off in the worker's settings removes them all.

export const BOT_PREFIX = "bot:";
export const isBot = uid => typeof uid === "string" && uid.startsWith(BOT_PREFIX);

// style: trend | breakout | meanrev | contrarian | momentum | hold | dips | funding | degen | scalp | short | index
// risk: share of account value used as margin per new position; tp/sl: % move from entry (null = none);
// hold: max minutes to keep a position; max: most positions at once
const STYLES = {
  trend:      {lev: [3, 8],   risk: [.15, .35], tp: [3, 6],    sl: [1.5, 4],  hold: [1440, 4320], max: [1, 3], wake: [.15, .25]},
  breakout:   {lev: [5, 15],  risk: [.2, .3],   tp: [2.5, 6],  sl: [1, 2.5],  hold: [480, 1440],  max: [1, 2], wake: [.2, .3]},
  meanrev:    {lev: [4, 10],  risk: [.2, .3],   tp: [1.2, 2.5],sl: [1.5, 3],  hold: [240, 600],   max: [1, 3], wake: [.2, .35]},
  contrarian: {lev: [4, 8],   risk: [.2, .3],   tp: [2, 5],    sl: [2, 5],    hold: [480, 900],   max: [1, 2], wake: [.2, .3]},
  momentum:   {lev: [4, 8],   risk: [.2, .35],  tp: [4, 7],    sl: [2, 3.5],  hold: [720, 1800],  max: [1, 2], wake: [.15, .25]},
  hold:       {lev: [1, 3],   risk: [.5, .9],   tp: null,      sl: null,      hold: [0, 0],       max: [1, 1], wake: [.08, .15]},
  dips:       {lev: [2, 4],   risk: [.3, .5],   tp: [4, 8],    sl: null,      hold: [0, 0],       max: [1, 1], wake: [.15, .25]},
  funding:    {lev: [2, 4],   risk: [.2, .3],   tp: null,      sl: [3, 5],    hold: [720, 1800],  max: [1, 2], wake: [.15, .25]},
  degen:      {lev: [25, 50], risk: [.3, .5],   tp: [2, 4],    sl: null,      hold: [60, 180],    max: [1, 1], wake: [.3, .45]},
  scalp:      {lev: [15, 25], risk: [.2, .3],   tp: [.5, .9],  sl: [.3, .6],  hold: [30, 60],     max: [1, 1], wake: [.35, .5]},
  short:      {lev: [3, 5],   risk: [.15, .25], tp: [5, 8],    sl: [2.5, 4],  hold: [1440, 2880], max: [1, 3], wake: [.15, .25]},
  index:      {lev: [1, 3],   risk: [.25, .35], tp: null,      sl: null,      hold: [0, 0],       max: [3, 3], wake: [.08, .12]},
};
const MARKETS = {
  majors: ["BTC", "ETH", "SOL"], btc: ["BTC"], eth: ["ETH"], sol: ["SOL"], hype: ["HYPE"], alts: ["XRP", "LINK", "AVAX", "SUI", "DOGE"],
  memes: ["kPEPE", "DOGE", "kBONK", "WIF"], mix: ["BTC", "ETH", "SOL", "HYPE", "DOGE", "SUI", "kPEPE"], stocks: ["xyz:NVDA", "xyz:TSLA", "xyz:AAPL", "xyz:SP500"],
  index: ["BTC", "ETH", "SOL"], weak: ["SOL", "DOGE", "SUI", "AVAX"],
};
// [name, style, markets]
const ROSTER = [
  ["James W.", "trend", "btc"], ["Priya S.", "meanrev", "majors"], ["Tom H.", "breakout", "sol"], ["Mei L.", "momentum", "hype"],
  ["Lucas B.", "scalp", "btc"], ["Aisha K.", "dips", "eth"], ["Daniel R.", "trend", "majors"], ["Sofia M.", "contrarian", "btc"],
  ["Kenji T.", "funding", "mix"], ["Olivia P.", "hold", "btc"], ["Marcus J.", "degen", "mix"], ["Hannah C.", "meanrev", "alts"],
  ["Ethan G.", "breakout", "eth"], ["Zara A.", "short", "weak"], ["Noah F.", "index", "index"], ["Chloe D.", "momentum", "majors"],
  ["Ravi N.", "trend", "stocks"], ["Emily T.", "dips", "btc"], ["Leo V.", "scalp", "eth"], ["Grace O.", "contrarian", "memes"],
  ["Sam K.", "trend", "sol"], ["Isabella R.", "meanrev", "btc"], ["Jack M.", "degen", "memes"], ["Nadia H.", "funding", "majors"],
  ["Oscar L.", "breakout", "hype"], ["Ava W.", "hold", "eth"], ["Ben S.", "momentum", "stocks"], ["Lina Z.", "short", "alts"],
  ["Ryan P.", "trend", "eth"], ["Maya G.", "meanrev", "sol"], ["Arjun D.", "breakout", "btc"], ["Ella J.", "dips", "sol"],
  ["Felix N.", "contrarian", "eth"], ["Ruby B.", "scalp", "sol"], ["Hugo C.", "momentum", "btc"], ["Yuki A.", "trend", "hype"],
  ["Matt E.", "degen", "majors"], ["Layla F.", "meanrev", "stocks"], ["Will T.", "index", "index"], ["Nina K.", "funding", "alts"],
  ["Josh R.", "breakout", "alts"], ["Amara O.", "dips", "hype"], ["Chris L.", "short", "weak"], ["Elena V.", "trend", "alts"],
  ["Dev P.", "momentum", "sol"], ["Sarah N.", "hold", "sol"], ["Alex Q.", "contrarian", "majors"], ["Ivy M.", "scalp", "majors"],
  ["Omar S.", "meanrev", "eth"], ["Kate B.", "trend", "memes"],
];
// small deterministic random numbers, so each bot keeps the same settings across restarts
function seeded(i) { let x = (i + 1) * 2654435761 % 4294967296; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }
const between = (r, [a, b], dp = 2) => +(a + r() * (b - a)).toFixed(dp);
export const BOTS = ROSTER.map(([name, style, mk], i) => {
  const st = STYLES[style], r = seeded(i);
  return {id: "h" + String(i + 1).padStart(2, "0"), name, style, coins: MARKETS[mk], lev: Math.round(between(r, st.lev, 0)), risk: between(r, st.risk),
          tp: st.tp ? between(r, st.tp, 1) : null, sl: st.sl ? between(r, st.sl, 1) : null, hold: Math.round(between(r, st.hold, 0)),
          max: Math.round(between(r, st.max, 0)), wake: between(r, st.wake)};
});
export const BOT_BY_UID = new Map(BOTS.map(b => [BOT_PREFIX + b.id, b]));

// ---------------------------------------------------------------- indicators
const ema = (xs, n) => { const k = 2 / (n + 1); let e = xs[0]; for (const x of xs) e = x * k + e * (1 - k); return e; };
const sma = (xs, n) => { const s = xs.slice(-n); return s.reduce((a, b) => a + b, 0) / s.length; };
const sd = (xs, n) => { const s = xs.slice(-n), m = sma(s, n); return Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / s.length); };
const pick = xs => xs[Math.floor(Math.random() * xs.length)];

// +1 long, -1 short, 0 nothing; `c` is {close[], high[], low[]} of 15-minute candles ending with the live mark
function signal(bot, c, m) {
  const cl = c && c.close, last = cl && cl[cl.length - 1];
  switch (bot.style) {
    case "trend": return ema(cl.slice(-60), 9) > ema(cl.slice(-60), 21) ? 1 : -1;
    case "breakout": {
      const hi = Math.max(...c.high.slice(-21, -1)), lo = Math.min(...c.low.slice(-21, -1));
      return last > hi ? 1 : last < lo ? -1 : 0;
    }
    case "meanrev": { const z = (last - sma(cl, 20)) / (sd(cl, 20) || 1); return z < -1.6 ? 1 : z > 1.6 ? -1 : 0; }
    case "contrarian": { const r = last / cl[cl.length - 17] - 1; return r > .012 ? -1 : r < -.012 ? 1 : 0; }
    case "momentum": { const r = last / cl[cl.length - 17] - 1; return r > .008 ? 1 : r < -.008 ? -1 : 0; }
    case "dips": return last < sma(cl, 48) * .99 ? 1 : 0;
    case "short": return last < sma(cl, 50) && ema(cl.slice(-40), 9) < ema(cl.slice(-40), 21) ? -1 : 0;
    case "scalp": { const r = last / cl[cl.length - 3] - 1; return r > .002 ? 1 : r < -.002 ? -1 : 0; }
    case "funding": return Math.abs(m.funding) > 0.000008 ? (m.funding > 0 ? -1 : 1) : 0;
    case "degen": return Math.random() < .5 ? 1 : -1;
    case "hold": case "index": return 1;
  }
  return 0;
}
const NEEDS_CANDLES = new Set(["trend", "breakout", "meanrev", "contrarian", "momentum", "dips", "short", "scalp"]);

// Decide what one bot does this minute. Returns [{path, body}] for LocalApp.handle.
// `candles(coin)` gives {close, high, low} or null when no data is available this minute.
export async function decide(bot, ex, candles, now = Date.now()) {
  const positions = ex.state.positions, mine = Object.keys(positions);
  let coin;
  if (bot.style === "funding") {
    // the market paying the most funding right now, or one we already hold
    const ranked = bot.coins.filter(c => { try { ex.market(c); return true; } catch { return false; } })
      .sort((a, b) => Math.abs(ex.market(b).funding) - Math.abs(ex.market(a).funding));
    coin = mine.length && Math.random() < .5 ? pick(mine) : ranked[0];
  } else if (bot.style === "index") {
    coin = bot.coins.find(c => !positions[c]) || pick(bot.coins);
  } else {
    coin = mine.length && Math.random() < .5 ? pick(mine) : pick(bot.coins);
  }
  let m;
  try { m = ex.market(coin); } catch { return []; }          // market not listed (any more)
  coin = m.name;

  let c = null;
  if (NEEDS_CANDLES.has(bot.style)) {
    c = await candles(coin);
    if (!c || c.close.length < 52) return [];
    c = {close: [...c.close, m.mark], high: [...c.high, m.mark], low: [...c.low, m.mark]};
  }
  const sig = signal(bot, c, m), pos = positions[coin];

  if (pos) {
    const dir = Math.sign(pos.size), held = (now - pos.opened_ms) / 60000;
    if (bot.hold && held > bot.hold) return [{path: "/api/close", body: {coin}}];
    if (bot.style === "dips" && m.mark > pos.entry * 1.05) return [{path: "/api/close", body: {coin}}];
    if (sig === -dir && !["hold", "index", "dips", "degen", "funding"].includes(bot.style)) return [{path: "/api/close", body: {coin}}];
    if (bot.style === "funding" && sig === -dir) return [{path: "/api/close", body: {coin}}];
    return [];
  }
  if (!sig || mine.length >= bot.max) return [];
  const equity = ex.equity(), avail = ex.available();
  const lev = Math.min(bot.lev, m.max_leverage);
  const margin = Math.min(equity * bot.risk, avail * .9);
  const usd = margin * lev;
  if (usd < 50) return [];
  const body = {coin, side: sig > 0 ? "buy" : "sell", size: Math.round(usd), unit: "usd", leverage: lev};
  if (bot.tp) body.tp = +(m.mark * (1 + sig * bot.tp / 100)).toPrecision(5);
  if (bot.sl) body.sl = +(m.mark * (1 - sig * bot.sl / 100)).toPrecision(5);
  return [{path: "/api/order", body}];
}
