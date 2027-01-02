# Aureous — notes for Claude

Aureous (aureous.trade) is a paper-trading site for Hyperliquid perpetuals, plus an optional live mode on
Hyperliquid testnet. Owner: Billy Storrs, Sydney time. README.md is the full
manual; this file is the short version plus the things that bite.
Read `docs/HANDOFF.md` first: what the original claude.ai chat built, decided and left open.

## How it's put together

- **Website**: static files in `aureous/web/`, served by Cloudflare Pages from the `gh-pages` branch.
  Publish with `scripts/publish_pages.sh` (runs `scripts/build_pages.py`, which also writes the FAQ,
  terms and about pages). Pushing `main` alone does NOT update the site.
- **Trading server**: Cloudflare Worker `aureous-api` in `worker/`, auto-deployed from `main`.
  One Durable Object `Exchange` (SQLite) holds every account, position, clan, call and setting.
  - `worker/index.js` routes, `worker/exchange.js` the exchange, `worker/calls.js` public calls,
    `worker/moderation.js` name/text checks, `worker/mailer.js` emails.
- **Sign-in**: Firebase Auth, project `aureous-14551` (Google + email). The worker checks Firebase ID
  tokens against Google's signing keys (`JWKS_URL`). Stay on the free Spark plan.
- **Trading maths**: `aureous/web/engine.js` is shared by the browser and the worker; `aureous/api.py`
  and `aureous/server.py` are the Python twin (terminal version). Keep the two in step —
  `tests/engine.test.mjs` and `tests/test_engine.py` run the same cases.
- **Markets**: Hyperliquid main dex plus HIP-3 builder dexes via `EXTRA_MARKETS` in engine.js
  (`{xyz: "*", io: ["ANTH"]}` — every trade.xyz stock/index, and Anthropic pre-IPO). Display names in
  `MARKET_LABELS`; ticker clashes show as "TICKER (dex)". Builder lists refresh at most every 10s
  because Hyperliquid rate-limits per IP (metaAndAssetCtxs weighs 20).
- **Live trading** (Aureous as a Hyperliquid frontend): `aureous/web/live.js` + bundled `aureous/web/vendor/hl-live.js`
  (built by `scripts/build_live.sh` from `scripts/live-entry.js`, @nktkas/hyperliquid + viem). Two sections in the top bar:
  Paper trading (email/Google sign-in) and Live trading (wallet is the sign-in; email sign-in, leaderboard, calls, clans hidden).
  The admin picks Off / Testnet / Mainnet (real money); every order carries the builder fee. Agent key per network in localStorage
  `aureous.live.v1` (`keys.mainnet`/`keys.testnet`). Builder (HIP-3) markets use asset 100000 + group*10000 + index, their own
  balance and isolated margin. Real-money orders are always confirmed. `worker/live-regions.js` hides live trading from the US,
  Ontario and sanctioned places (Cloudflare country); keep that list in line with Hyperliquid's terms. Never change a trader's
  Hyperliquid account settings (e.g. abstraction modes) without them choosing it. Test: `NET=mainnet node tests/server/live.browser.cjs`.
- **Look**: bg #0C0D10, panel #131418, text #ECE8E1, gold #D1A85A, long #26B58A, short #E5575E.
  Cinzel for the wordmark only, Inter everywhere else (mostly regular weight, exchange-style; IBM Plex Sans is the fallback). Themes/accents in `aureous/web/theme.js`.
- **Posts from X**: `worker/posts.js` reads X's API (pay-per-use, $0.005/post) on the cron and a 20s DO alarm while
  someone watches; `aureous/web/posts.js` is the Posts tab. Needs secret `X_BEARER_TOKEN`; account list and daily cap
  in the admin dashboard. Keep reads cheap: one search for all accounts with since_id, no media/user expansions.
- **Posts from Truth Social**: same tab, same files, free. truthsocial.com refuses our server (403), so Trump's posts
  come from trumpstruth.org's public RSS feed (`parseArchiveFeed`, ETag, at most every 30s); other accounts try
  truthsocial.com's Mastodon-style API. Don't try to get past Truth Social's bot blocking. Local servers need
  `--var TRUTH_API_URL:http://127.0.0.1:8500/ts --var TRUMP_FEED_URL:http://127.0.0.1:8500/ts/feed`.
- **Trader tools** (`worker/extras.js` + `aureous/web/alerts.js`, `calendar.js`, `journal.js`, `replay.html`): price and
  liquidation alerts (site/browser/email), economic calendar (Forex Factory weekly feed hourly + `FOMC` dates in extras.js:
  add each new year's Fed dates), news dots on the chart, monthly seasons with trophies, following traders, trade journal,
  replay of a past day. Alerts/follows reach the browser through the `events` table (kinds `alert`, `follow`).
  Local servers also need `--var CAL_URL:http://127.0.0.1:8500/cal/week.json`; tests use `--var TEST_HOOKS:1` (never in production).
- **House bots** (`worker/bots.js`): 50 accounts trading from the cron job, ordinary names, no BOT tag; the site
  discloses them (About page, FAQ, leaderboard header). Keep them out of seasons/trophies, clans, calls and admin
  people-counts. `BOTS=off` removes them; every test server except `bots.check` runs with `--var BOTS:off`.
- **Strategy bots (private, paper only)**: `worker/strategies/` — the BTC weekend sell-off bounce. `weekend-bounce.js` holds every
  rule and is shared by the replay (`tools/weekend-bounce/replay.mjs`, Tests A and B must keep matching) and the live bot
  (`weekend-bounce-live.js`, run from the cron, own `wb_*` tables). Simulated orders only: never add order, key or signature code,
  never switch it to real money. Owner-only results on the admin page (`/api/admin/strategies`); keep it off the public leaderboard,
  seasons and people counts. `STRATEGIES=off` stops it; test servers use `--var STRATEGIES:off` except `strategy.check`.
  The NYSE calendar runs to 2030 (`make_nyse_calendar.py` regenerates it); the bot refuses dates past it.
- **Practice mode and tour**: signed-out visitors trade on a browser-only practice account (`practicing()` in index.html);
  `tour.js` shows a first-visit tour. Browser tests set localStorage `aureous.toured`.

## Testing

`scripts/dev.sh` starts the stand-in Hyperliquid (8500), `wrangler dev` (8787) and a local copy of
the site (8400). Then run the checks listed under "Tests" in README.md. Some checks need a fresh
server: `npx wrangler dev --port 8788 --persist-to <empty dir> ...` with the same `--var`s.
`api.check` needs `--test-scheduled`. Browser tests use Playwright.

## Rules

- Never commit `.dev.vars` or any real key. Real secrets (Resend key, Firebase service account,
  admin emails) live only in Cloudflare → aureous-api → Settings → Variables and Secrets.
- Pushing `main` deploys the live trading server — run the tests first.
- Commit and publish as the owner: `git config --global user.name "Billy Storrs"` and
  `git config --global user.email 350948667+avastious@users.noreply.github.com` (GitHub's private address, so the owner's email stays out of the public repo) (global, because `publish_pages.sh` commits in a temporary
  folder). Commit messages are a summary line and a description only, with no trailers.
- Never delete, move or push to the `checkpoint/*` branches. They are the owner's restore points:
  `checkpoint/2026-11-21-code` (main) and `checkpoint/2026-11-21-site` (gh-pages), a known-good
  state from before work moved to Claude Code. To restore, make new commits on `main`/`gh-pages`
  that bring the files back to the checkpoint (e.g. `git checkout checkpoint/2026-11-21-code -- .`),
  never force-push.
- Write user-facing text in plain English; the owner isn't a developer, so explain dashboard steps
  click by click with direct links.

## Unfinished

- **TikTok edits** (`tools/tiktok/`): `render.py` makes a vertical video per winning trade in
  `trades.json` (names hidden), `sound.py` makes the music. Needs real candles in
  `tools/tiktok/candles/<id>.json` (`[[t,o,h,l,c,v],...]` from Hyperliquid candleSnapshot), then
  `python3 render.py <id>`. The plan was 5 videos uploaded to TikTok as "Only me" first.
- Live trading has only been tested against the stand-in (signatures checked with Hyperliquid's SDK); do a small real round trip on mainnet and testnet.
- Brand files: `brand/linkedin/` (LinkedIn logo/cover for Aureous and Aureous Research),
  `brand/gold/` (metallic gold coin and lockup), `brand/canvas/` (the design canvas source).
