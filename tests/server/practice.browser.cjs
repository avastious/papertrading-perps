// A first-time visitor (Playwright): the tour, practice trades before signing in (kept in the browser), and switching
// to the real account on sign-in and back to practice on sign-out. Run scripts/dev.sh first, then:
//   node tests/server/practice.browser.cjs [screenshot dir]
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const MOCK = 'http://127.0.0.1:8500', API = 'http://127.0.0.1:8787', SITE = 'http://127.0.0.1:8400/';
const OUT = process.argv[2] || '';
let pass = 0, fail = 0;
const ok = (c, l, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${l}${x ? '  ' + x : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const R = Math.random().toString(36).slice(2, 6);
// a stand-in sign-in that starts signed out; window.__signIn() / the sign-out button switch it
const backend = uid => `window.AUREOUS_TEST_BACKEND = (() => { let cb = null, user = null;
  window.__signIn = () => { user = {uid:'${uid}', name:'Pat Practice', email:'pat-${R}@example.com', emailVerified:true, provider:'google.com'}; cb && cb(user); };
  return { onUser(f){ cb = f; setTimeout(() => f(user), 30); },
    async token(){ const r = await fetch('${MOCK}/token?uid=' + user.uid + '&name=' + encodeURIComponent(user.name) + '&email=' + encodeURIComponent(user.email) + '&verified=1'); return (await r.json()).token; },
    async signInWith(){ window.__signIn(); }, async signInEmail(){}, async signUpEmail(){}, async resetPassword(){}, async signOut(){ user = null; cb && cb(null); }, async reauth(){}, async deleteUser(){} }; })();`;
async function newContext(browser, opts) {
  const ctx = await browser.newContext(opts);
  await ctx.route('https://api.hyperliquid.xyz/**', async route => {
    const hdr = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: hdr });
    const rr = await fetch(MOCK + '/info', { method: 'POST', body: route.request().postData() });
    route.fulfill({ status: 200, headers: hdr, body: await rr.text() });
  });
  return ctx;
}

(async () => {
  await fetch(MOCK + '/set', { method: 'POST', body: JSON.stringify({ px: { BTC: 77800, ETH: 2266.4 } }) });
  const browser = await chromium.launch();
  let ctx = await newContext(browser, { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  await ctx.addInitScript(backend('pr-' + R));
  let page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(SITE, { waitUntil: 'networkidle' });

  // ---------------- the tour, first visit
  await page.waitForSelector('#tourPop:not([hidden])', { timeout: 8000 }).catch(() => {});
  ok(await page.isVisible('#tourPop') && /Pick a market/.test(await page.textContent('#tourPop')) && (await page.textContent('#tourStep')) === '1 of 5', 'a first visit starts the tour');
  if (OUT) await page.screenshot({ path: OUT + '/tour-1.png' });
  const titles = [];
  for (let i = 0; i < 4; i++) { await page.click('#tourNext'); await sleep(450); titles.push(await page.textContent('#tourTitle')); }
  ok(titles.join('|') === 'Choose how much to put in|Pick your leverage|Long or short|Follow your trades', 'it walks through the size, leverage, Long/Short and the tabs', titles.join(' | '));
  if (OUT) await page.screenshot({ path: OUT + '/tour-5.png' });
  ok((await page.textContent('#tourNext')) === 'Start trading', 'the last step says Start trading');
  await page.click('#tourNext');
  ok(await page.isHidden('#tourPop') && await page.isHidden('#tourRing'), 'and it closes');

  // ---------------- practice before signing in
  await page.waitForFunction(() => /Practice mode/.test(document.querySelector('#saveNote').textContent), null, { timeout: 8000 }).catch(() => {});
  ok(/Practice mode/.test(await page.textContent('#saveNote')) && await page.isVisible('#saveNote [data-signin]'), 'signed out, the account panel says it is practice mode, with a Sign in link');
  ok(/\(practice\)$/.test(await page.textContent('#submit')), 'the order button says (practice)', await page.textContent('#submit'));
  await page.fill('#size', '500'); await page.click('#levChips [data-lev="10"]');
  await page.click('#submit');
  await page.waitForSelector('#bview td .coinlink', { timeout: 8000 }).catch(() => {});
  ok(/BTC/.test(await page.textContent('#bview')) && /Long 10x/.test(await page.textContent('#bview')), 'a practice trade opens without signing in');
  const nudge = await page.waitForSelector('.toast:has-text("Sign in to trade for the leaderboard")', { timeout: 5000 }).then(() => true).catch(() => false);
  ok(nudge, 'then a gentle nudge to sign in');
  if (OUT) await page.screenshot({ path: OUT + '/practice.png' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#bview td .coinlink', { timeout: 8000 }).catch(() => {});
  ok(/Long 10x/.test(await page.textContent('#bview')) && await page.isHidden('#tourPop'), 'practice trades are still there after a reload; the tour does not come back');

  // ---------------- sign in: the real account; sign out: practice again
  await page.evaluate(() => window.__signIn());
  await page.waitForFunction(() => S.acct && S.acct.server && S.user && /server/.test(document.querySelector('#saveNote').textContent), null, { timeout: 10000 }).catch(() => {});
  const real = await page.textContent('#bview');
  ok(!/Long 10x/.test(real) && /No open positions/.test(real) && !/\(practice\)/.test(await page.textContent('#submit')), 'signing in shows the real account, without the practice trades');
  await page.fill('#size', '300'); await page.click('[data-side=sell]'); await page.click('#submit');
  await page.waitForSelector('#bview td .coinlink', { timeout: 8000 }).catch(() => {});
  ok(/Short 10x/.test(await page.textContent('#bview')), 'and trades go to the server account');
  await page.click('#userBtn'); await page.click('#signOutBtn');
  await page.waitForFunction(() => /Practice mode/.test(document.querySelector('#saveNote').textContent), null, { timeout: 8000 }).catch(() => {});
  const back = await page.textContent('#bview');
  ok(/Long 10x/.test(back) && !/Short 10x/.test(back), 'signing out goes back to the practice account');
  await page.click('[data-tour]');
  ok(await page.isVisible('#tourPop'), 'the Tour link starts the tour again');
  await page.keyboard.press('Escape');
  ok(await page.isHidden('#tourPop'), 'Escape closes it');
  ok(!errors.length, 'no page errors', errors.join(' | '));
  await ctx.close();

  // ---------------- phone
  ctx = await newContext(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  await ctx.addInitScript(backend('pr2-' + R));
  page = await ctx.newPage();
  await page.goto(SITE, { waitUntil: 'networkidle' });
  await page.waitForSelector('#tourPop:not([hidden])', { timeout: 8000 }).catch(() => {});
  const fits = await page.evaluate(() => { const r = document.querySelector('#tourPop').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
  ok(fits, 'on a phone the tour fits on the screen');
  for (let i = 0; i < 2; i++) { await page.click('#tourNext'); await sleep(500); }
  const fits2 = await page.evaluate(() => { const r = document.querySelector('#tourPop').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
  ok(fits2, 'including further down the page', await page.textContent('#tourTitle'));
  if (OUT) await page.screenshot({ path: OUT + '/tour-phone.png' });
  await ctx.close();
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
