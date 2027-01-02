// aureous-api: the Aureous trading server on Cloudflare Workers.
//
//   GET  /api/leaderboard          public; top accounts by value (plus your rank when signed in)
//   GET  /api/account?since=N      your account (created on first visit with $10,000)
//   POST /api/order|close|cancel|tpsl|leverage|reset   trade (same bodies as the local server)
//   GET  /api/trader/<id>          public profile: value, badges, open positions and recent trades
//   GET  /api/calls                public calls with their thesis and live result (?sort=top, ?status=open, ?coin=, ?pid=, ?id=)
//   POST /api/call                 {coin, thesis}: publicly call a position you hold; POST /api/call/vote {id, vote: 1|-1|0}
//   GET  /api/posts?after=<id>     public; live posts on X from the accounts the owner follows (see posts.js)
//   POST /api/profile {name}       set your leaderboard name
//   POST /api/privacy {private}    hide (or show) your positions and trades on your profile
//   POST /api/delete               delete your account data
//   GET  /api/clans                public; clan leaderboard (plus your clan when signed in)
//   GET  /api/clan/<TAG>           public; a clan's members ranked (plus the invite link for members)
//   GET  /api/invite/<code>        public; which clan an invite link is for
//   POST /api/clan/create {name, tag} | join {code} | leave | invite (new link) | kick {pid} | rename {name}
//   GET  /api/season               public; this month's season ranking (return since the season began) and last season's winners
//   GET  /api/calendar             public; upcoming US economic releases (Fed, inflation, jobs)
//   GET|POST /api/alerts           your price and liquidation alerts {action: add|remove|clear, kind: price|liq, coin, value, email}
//   GET  /api/following, POST /api/follow {pid, on}   traders you follow (told when they open a trade)
//   GET  /api/notes, POST /api/note {key, text}        your private trade journal notes
//   /api/admin/...                 owner-only dashboard data (overview, user detail, rename/reset/remove, clan-remove)
//
// Every request except the leaderboard needs "Authorization: Bearer <Firebase ID token>".
import {verifyIdToken, AuthError} from "./firebase-auth.js";
import {hideLive} from "./live-regions.js";
export {Exchange} from "./exchange.js";

const MAX_BODY = 4096;

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Max-Age": "86400", "Vary": "Origin"};
}
const json = (obj, status, headers) => new Response(JSON.stringify(obj), {status,
  headers: {"Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers}});
const exchange = env => env.EXCHANGE.get(env.EXCHANGE.idFromName("global"));

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, {status: cors["Access-Control-Allow-Origin"] ? 204 : 403, headers: cors});
    // where the visitor is (Cloudflare), to hide live trading where Hyperliquid refuses it; tests can pretend with ?country=
    const cf = req.cf || {}, fake = env.TEST_HOOKS === "1" ? new URL(req.url).searchParams.get("country") : null;
    // (local test servers get a made-up US location from wrangler, so there only ?country counts)
    const where = fake ? {country: fake.split("-")[0], region: fake.split("-")[1]} : env.TEST_HOOKS === "1" ? {} : {country: cf.country, region: cf.regionCode};
    const isAdmin = new URL(req.url).pathname.startsWith("/api/admin/");
    const reply = r => json(r.ok === false ? {ok: false, error: r.error, code: r.code, state: r.state, events: r.events} : isAdmin ? r : hideLive(r, where), r.ok === false ? r.status || 500 : 200, cors);
    const readBody = async () => {
      const t = await req.text();
      if (t.length > MAX_BODY) return null;
      try { const b = t ? JSON.parse(t) : {}; return b && typeof b === "object" && !Array.isArray(b) ? b : {}; } catch { return {}; }
    };

    try {
      if (url.pathname === "/" || url.pathname === "/api/health") return json({ok: true, service: "aureous-api"}, 200, cors);

      // who is asking (optional for the leaderboard, required for everything else)
      let user = null;
      const auth = req.headers.get("Authorization") || "";
      if (auth.startsWith("Bearer ")) {
        user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID, env.JWKS_URL || undefined);
        if (user.uid.startsWith("bot:")) throw new AuthError("Invalid account.");   // reserved for the house bots
      }
      const ex = exchange(env);

      if (url.pathname === "/api/leaderboard" && req.method === "GET") return reply(await ex.leaderboard(user ? user.uid : null));
      const tm = /^\/api\/trader\/([0-9a-f]{12})$/.exec(url.pathname);
      if (tm && req.method === "GET") return reply(await ex.trader(tm[1], user ? user.uid : null));
      if (url.pathname === "/api/config" && req.method === "GET") return reply(await ex.config());
      if (url.pathname === "/api/calls" && req.method === "GET") {
        const q = Object.fromEntries(["sort", "status", "coin", "pid", "id"].map(k => [k, url.searchParams.get(k) || undefined]));
        return reply(await ex.calls(q, user ? user.uid : null));
      }
      if (url.pathname === "/api/season" && req.method === "GET") return reply(await ex.seasonBoard(user ? user.uid : null));
      if (url.pathname === "/api/calendar" && req.method === "GET") return reply(await ex.calendar());
      if (env.TEST_HOOKS === "1" && url.pathname === "/api/test/season-end" && req.method === "POST") return reply({ok: true, season: await ex.ensureSeason(Date.now(), true)});
      if (env.TEST_HOOKS === "1" && url.pathname === "/api/test/strategy-run" && req.method === "POST") {
        let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
        return reply({ok: true, ...(await ex.wbTick(+b.now || Date.now()))});
      }
      if (env.TEST_HOOKS === "1" && url.pathname === "/api/test/calendar" && req.method === "POST") return reply({ok: true, ...(await ex.fetchCalendar(true))});
      if (url.pathname === "/api/posts" && req.method === "GET") return reply(await ex.postsFeed(url.searchParams.get("after") || ""));
      if (url.pathname === "/api/clans" && req.method === "GET") return reply(await ex.clans(user ? user.uid : null));
      const cm = /^\/api\/clan\/([A-Za-z0-9]{2,5})$/.exec(url.pathname);
      if (cm && req.method === "GET") return reply(await ex.clanInfo(cm[1], user ? user.uid : null));
      const im = /^\/api\/invite\/([A-Za-z0-9]{6,16})$/.exec(url.pathname);
      if (im && req.method === "GET") return reply(await ex.clanPreview(im[1]));
      // ---- email codes (see mailer.js): which kind of email the site can send, and password resets (no sign-in)
      if (url.pathname === "/api/auth-config" && req.method === "GET") return reply(await ex.authConfig());
      if (req.method === "POST" && /^\/api\/(email-check|reset\/send|reset\/confirm)$/.test(url.pathname)) {
        const b = await readBody(); if (!b) return json({ok: false, error: "Request too large."}, 413, cors);
        const ip = req.headers.get("CF-Connecting-IP") || "local";
        if (url.pathname === "/api/email-check") return reply(await ex.emailCheck(b.email));
        if (url.pathname === "/api/reset/send") return reply(await ex.resetSend(b.email, ip));
        return reply(await ex.resetConfirm(b.email, b.code, b.password, ip));
      }
      if (!user) return json({ok: false, error: "Sign in to trade."}, 401, cors);

      // ---- email/password accounts must use a real address they've confirmed
      if (user.provider === "password") {
        if (req.method === "POST" && /^\/api\/verify\/(send|confirm)$/.test(url.pathname)) {
          const b = await readBody(); if (!b) return json({ok: false, error: "Request too large."}, 413, cors);
          return reply(url.pathname.endsWith("send") ? await ex.verifySend(user) : await ex.verifyConfirm(user, b.code));
        }
        if (url.pathname !== "/api/delete") {
          const gate = await ex.emailGate(user.email, user.emailVerified);
          if (gate) return reply(gate);
        }
      }

      // ---- admin: only the site owner's verified sign-in email (the ADMIN_EMAILS secret in Cloudflare)
      if (url.pathname.startsWith("/api/admin/")) {
        const admins = (env.ADMIN_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
        if (!user.emailVerified || !user.email || !admins.includes(user.email.toLowerCase())) {
          return json({ok: false, error: "This page is only for the site owner."}, 403, cors);
        }
        if (url.pathname === "/api/admin/overview" && req.method === "GET") return reply(await ex.adminOverview());
        const um = /^\/api\/admin\/user\/([\w-]{1,128})$/.exec(url.pathname);
        if (um && req.method === "GET") return reply(await ex.adminUser(um[1]));
        if (url.pathname === "/api/admin/settings" && req.method === "POST") {
          let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
          return reply(await ex.adminSettings(b));
        }
        if (url.pathname === "/api/admin/posts" && req.method === "GET") return reply(await ex.postsStatus());
        // private strategy bots (paper only): owner-only leaderboard, logs and alerts
        if (url.pathname === "/api/admin/strategies" && req.method === "GET") return reply(await ex.strategiesAdmin());
        if (url.pathname === "/api/admin/strategies" && req.method === "POST") {
          let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
          return reply(await ex.strategiesAction(b));
        }
        if (url.pathname === "/api/admin/posts" && req.method === "POST") {
          let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
          return reply(await ex.adminPosts(b));
        }
        if (url.pathname === "/api/admin/call-remove" && req.method === "POST") {
          let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
          return reply(await ex.adminCallRemove(b.id));
        }
        if (url.pathname === "/api/admin/clan-remove" && req.method === "POST") {
          let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
          return reply(await ex.adminClanRemove(b.tag));
        }
        const am = /^\/api\/admin\/(rename|reset|remove)$/.exec(url.pathname);
        if (am && req.method === "POST") {
          let b = {}; try { b = JSON.parse(await req.text() || "{}"); } catch {}
          if (typeof b.uid !== "string") return json({ok: false, error: "Missing trader."}, 400, cors);
          return reply(await ex.adminAction(am[1], b.uid, b));
        }
        return json({ok: false, error: "Not found"}, 404, cors);
      }

      if (url.pathname === "/api/alerts" && req.method === "GET") return reply(await ex.alertsList(user.uid));
      if (url.pathname === "/api/following" && req.method === "GET") return reply(await ex.following(user.uid));
      if (url.pathname === "/api/notes" && req.method === "GET") return reply(await ex.notes(user.uid));
      if (url.pathname === "/api/account" && req.method === "GET") {
        return reply(await ex.account(user.uid, {name: user.name}, +url.searchParams.get("since") || 0));
      }
      if (req.method !== "POST") return json({ok: false, error: "Not found"}, 404, cors);
      const text = await req.text();
      if (text.length > MAX_BODY) return json({ok: false, error: "Request too large."}, 413, cors);
      let body = {};
      try { body = text ? JSON.parse(text) : {}; } catch { return json({ok: false, error: "Body must be JSON."}, 400, cors); }
      if (!body || typeof body !== "object" || Array.isArray(body)) body = {};

      if (url.pathname === "/api/profile") return reply(await ex.setName(user.uid, body.name));
      if (url.pathname === "/api/privacy") return reply(await ex.setPrivate(user.uid, body.private === true));
      if (url.pathname === "/api/delete") return reply(await ex.remove(user.uid));
      if (url.pathname === "/api/call") return reply(await ex.postCall(user.uid, body));
      if (url.pathname === "/api/alerts") return reply(await ex.alertsAction({uid: user.uid, email: user.email, emailVerified: user.emailVerified}, body));
      if (url.pathname === "/api/follow") return reply(await ex.follow(user.uid, body));
      if (url.pathname === "/api/note") return reply(await ex.setNote(user.uid, body));
      if (url.pathname === "/api/call/vote") return reply(await ex.voteCall(user.uid, body));
      const ca = /^\/api\/clan\/(create|join|leave|invite|kick|rename)$/.exec(url.pathname);
      if (ca) return reply(await ex.clanAction(user.uid, {name: user.name}, ca[1], body));
      return reply(await ex.act(user.uid, {name: user.name}, url.pathname, body, +body.since || 0));
    } catch (e) {
      if (e instanceof AuthError) return json({ok: false, error: e.message}, 401, cors);
      console.error(e);
      return json({ok: false, error: "Server error."}, 500, cors);
    }
  },

  // Cron Trigger (see wrangler.jsonc): settle stops, limits, funding and liquidations every minute
  async scheduled(event, env, ctx) {
    ctx.waitUntil(exchange(env).tick().then(r => console.log("tick", JSON.stringify(r))));
  },
};
