// Live trading: Aureous as a Hyperliquid frontend. Real orders from the trader's own wallet, on Hyperliquid's mainnet
// (real money) or testnet (test money), whichever the site owner picks in /admin (off by default).
// The trader's wallet (MetaMask, Rabby…) approves a trading key that lives in this browser; that key signs orders,
// which go straight to Hyperliquid. Aureous never holds funds or keys on its server. Orders carry the Aureous builder
// fee when the owner has set one. Markets: Hyperliquid's main list plus the builder (HIP-3) groups in engine.js's
// EXTRA_MARKETS (stocks, pre-IPO); each group has its own balance on Hyperliquid and most are isolated margin only.
// Uses the page's helpers ($, S, market, toast, usd, fpx, cname, esc, num…) from index.html.
(function () {
  "use strict";
  const NETS = {
    testnet: {isTestnet: true, label: "Testnet", app: "https://app.hyperliquid-testnet.xyz", real: false},
    mainnet: {isTestnet: false, label: "Mainnet", app: "https://app.hyperliquid.xyz", real: true},
  };
  const KEY = "aureous.live.v1";
  const SLIPPAGE = 0.05;                 // market orders: limit price 5% through the mid, filled now or cancelled
  const FULL_EVERY = 5;                  // every 5th refresh (15s) also reads every group's balance, orders and fills
  const L = {
    cfg: null, net: null, on: false, lib: null, wallet: null, user: null, agent: null, exAgent: null, exMain: null, info: null,
    meta: null, dexes: [], mids: {}, states: {}, state: null, orders: [], fills: [], levSet: {}, busy: false, err: null, timer: 0, tick: 0,
  };
  window.AureousLive = L;

  const store = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
  const save = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  const keyFor = net => { const st = store(); return (st.keys || {})[net] || (st.network === net ? st.key : null) || null; };  // v1 kept one testnet key
  const setKey = (net, key) => { const st = store(); st.keys = {...(st.keys || {})}; if (key) st.keys[net] = key; else delete st.keys[net]; delete st.key; delete st.network; save(st); };
  const short = a => a ? a.slice(0, 6) + "…" + a.slice(-4) : "";
  const apiUrl = () => window.AUREOUS_LIVE_API || undefined;     // tests point this at a stand-in
  const feePct = f => (f / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "") + "%";
  const N = () => NETS[L.net] || NETS.testnet;
  L.real = () => L.enabled() && N().real;
  L.label = () => N().label;
  const dexOf = coin => coin.includes(":") ? coin.split(":")[0] : "";

  // ------------------------------------------------------------------ config from the server
  L.config = c => {
    const was = L.enabled(), wasNet = L.net;
    L.cfg = c;
    L.net = NETS[c && c.live] ? c.live : null;
    const en = L.enabled();
    if (en && wasNet && wasNet !== L.net) reset(true);          // the owner switched networks: start clean
    $("#modeSwitch").hidden = !en;
    $("#liveTab").hidden = !en;
    labels(); renderWallet();
    if (!en && L.on) setMode(false);
    if (en && !was && store().mode === "live") setMode(true);
  };
  L.enabled = () => !!L.net;
  L.builder = () => (L.cfg && /^0x[0-9a-f]{40}$/.test(L.cfg.builder || "") && L.cfg.builder_fee > 0) ? {b: L.cfg.builder, f: L.cfg.builder_fee} : null;
  // every label on the page that names the network
  function labels() {
    if (!L.net) return;
    const n = N();
    document.documentElement.classList.toggle("live-real", n.real);
    document.querySelectorAll(".net-tag").forEach(t => t.textContent = n.real ? "Real money" : "Testnet");
    const ban = $(".live-banner");
    if (ban) ban.innerHTML = n.real ? "<b>Live on Hyperliquid: real orders with real money.</b> Trades can't be undone and you can lose what you put in."
                                    : "Live on Hyperliquid's testnet: real orders, test money with no value.";
    const tab = $("#liveTab"); if (tab) tab.textContent = n.real ? "Live" : "Live (testnet)";
    const dt = $("#sTnPxLabel"); if (dt) dt.textContent = n.real ? "Hyperliquid price" : "Testnet price";
  }

  // ------------------------------------------------------------------ library (loaded only when someone goes live)
  async function lib() {
    if (!L.lib) {
      await new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "vendor/hl-live.js"; s.onload = ok; s.onerror = () => bad(new Error("Couldn't load the live trading library.")); document.head.appendChild(s); });
      L.lib = window.AureousHL;
    }
    if (!L.transport || L.transportNet !== L.net) {
      L.transport = new L.lib.HttpTransport({isTestnet: N().isTestnet, apiUrl: apiUrl()});
      L.transportNet = L.net; L.info = new L.lib.InfoClient({transport: L.transport});
    }
    return L.lib;
  }
  function reset(keepWallet) {
    Object.assign(L, {transport: null, info: null, meta: null, dexes: [], mids: {}, states: {}, state: null, orders: [], fills: [], levSet: {}, agent: null, exAgent: null, exMain: null, err: null, tick: 0});
    if (!keepWallet) Object.assign(L, {wallet: null, user: null});
  }

  // ------------------------------------------------------------------ paper / live switch
  function setMode(live) {
    L.on = live;
    const st = store(); st.mode = live ? "live" : "paper"; save(st);
    document.documentElement.classList.toggle("live-on", live);
    document.querySelectorAll("#modeSwitch [data-mode]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.mode === "live") === live)));
    $("#liveAcct").hidden = !live;
    $("#paperAcct").hidden = live;
    if (live) { $("#tpslOn").checked = false; $("#tpslFields").hidden = true; }
    $("#tpslWrap").hidden = live || S.type === "limit";
    clearInterval(L.timer);
    if (live) { boot().catch(e => fail(e)); L.timer = setInterval(() => refresh().catch(() => {}), 3000); const t = document.querySelector('#btabs [data-t="live"]'); t.click(); t.parentElement.scrollLeft = t.offsetLeft - 16; }
    else if (S.tab === "live") document.querySelector('#btabs [data-t="positions"]').click();
    syncLeverage(); renderSummary(); render(); renderWallet();
  }
  async function boot() {
    await lib();
    const st = store();
    if (st.user && !L.user) L.user = st.user;
    const key = L.user && keyFor(L.net);
    if (key && !L.exAgent) { L.agent = L.lib.privateKeyToAccount(key); L.exAgent = new L.lib.ExchangeClient({transport: L.transport, wallet: L.agent}); }
    if (L.wallet && !L.exMain) L.exMain = new L.lib.ExchangeClient({transport: L.transport, wallet: L.wallet});
    await refresh(true);
  }
  const fail = e => { L.err = friendly(e); render(); };
  function friendly(e, coin) {
    const m = String((e && (e.shortMessage || e.message)) || e || "Something went wrong.");
    const real = N().real, money = real ? "USDC" : "test USDC";
    if (/user rejected|denied|rejected the request/i.test(m)) return "You cancelled it in your wallet.";
    if (/does not exist|not exist/i.test(m) && /agent|api wallet|user/i.test(m)) return "Your trading key isn't active on Hyperliquid. Press Enable live trading again.";
    if (/deposit/i.test(m)) return real ? "This wallet has no USDC on Hyperliquid yet. Deposit some on app.hyperliquid.xyz first." : "This wallet has no test USDC on Hyperliquid's testnet yet. Get some from the faucet first.";
    if (coin && dexOf(coin) && /insufficient margin|not enough|margin/i.test(m))
      return `Not enough ${money} in your ${dexOf(coin)} balance. ${cname(coin)} trades in its own group on Hyperliquid with its own balance: move USDC into it on Hyperliquid's site (Portfolio, then Transfer), then try again.`;
    if (/insufficient margin|not enough/i.test(m)) return `Not enough ${money} for that order.`;
    if (/minimum value of \$?10/i.test(m)) return "Hyperliquid's smallest order is $10 of position value.";
    if (/builder/i.test(m) && /insufficient|balance/i.test(m)) return "Live trading is paused: the Aureous builder account needs more funds on Hyperliquid. The site owner has been told on the admin page.";
    return m.replace(/^.*?Error:\s*/, "").slice(0, 220);
  }

  // ------------------------------------------------------------------ wallet: connect, enable trading, disconnect
  L.connect = async () => {
    const eth = window.ethereum;
    if (!eth) { L.err = "No wallet found in this browser. Install Rabby or MetaMask (or open Aureous in your wallet app's browser), then try again."; render(); return; }
    L.busy = true; L.err = null; render();
    try {
      await lib();
      const w = await L.lib.browserWallet(eth);
      L.wallet = w.client;
      const user = w.address.toLowerCase();
      if (store().user !== user) { save({mode: "live", user}); L.agent = null; L.exAgent = null; }
      L.user = user;
      L.exMain = new L.lib.ExchangeClient({transport: L.transport, wallet: L.wallet});
      const key = keyFor(L.net);
      if (key && !L.exAgent) { L.agent = L.lib.privateKeyToAccount(key); L.exAgent = new L.lib.ExchangeClient({transport: L.transport, wallet: L.agent}); }
      await refresh(true);
    } catch (e) { fail(e); } finally { L.busy = false; render(); renderSummary(); }
  };
  // One-time setup per network: a trading key for this browser (approved by the wallet, can trade but never withdraw),
  // plus the Aureous builder fee if the site owner has set one.
  L.enable = async () => {
    if (!L.exMain) { await L.connect(); if (!L.exMain) return; }
    if (N().real && !store().realOk) {
      const ok = confirm("Live trading on Hyperliquid uses real money.\n\nOrders are real and can't be undone, leverage can lose more than you expect, and a position can be liquidated. " +
        "Aureous is a website that sends your orders to Hyperliquid: it never holds your money or your wallet's keys, and it isn't financial advice.\n\nPress OK if you understand and want to continue.");
      if (!ok) return;
      save({...store(), realOk: Date.now()});
    }
    L.busy = true; L.err = null; render();
    try {
      const key = L.lib.generatePrivateKey(), agent = L.lib.privateKeyToAccount(key);
      await L.exMain.approveAgent({agentAddress: agent.address, agentName: "aureous"});
      const b = L.builder();
      if (b) {
        let have = 0; try { have = +(await L.info.maxBuilderFee({user: L.user, builder: b.b})) || 0; } catch {}
        if (have < b.f) await L.exMain.approveBuilderFee({builder: b.b, maxFeeRate: feePct(b.f)});
      }
      setKey(L.net, key);
      L.agent = agent; L.exAgent = new L.lib.ExchangeClient({transport: L.transport, wallet: agent}); L.levSet = {};
      toast(N().real ? "Live trading is ready on Hyperliquid." : "Live trading is ready on Hyperliquid's testnet.", "fill");
      await refresh(true);
    } catch (e) { fail(e); } finally { L.busy = false; render(); renderSummary(); }
  };
  L.disconnect = () => {
    save({mode: "live"}); reset(false);
    render(); renderSummary();
  };

  // ------------------------------------------------------------------ market data and account from Hyperliquid
  async function loadMeta() {
    const meta = await L.info.meta();
    const m = Object.fromEntries(meta.universe.map((u, i) => [u.name, {asset: i, szDec: u.szDecimals, maxLev: u.maxLeverage, delisted: u.isDelisted, isolated: !!u.onlyIsolated, dex: ""}]));
    // builder groups (stocks, pre-IPO): asset number = 100000 + group index * 10000 + position in the group
    const want = Object.keys((window.Aureous && Aureous.EXTRA_MARKETS) || {});
    let list = [];
    try { list = want.length ? await L.info.perpDexs() : []; } catch {}
    const dexes = [];
    await Promise.all((list || []).map(async (d, idx) => {
      if (!d || !want.includes(d.name)) return;
      try {
        const dm = await L.info.meta({dex: d.name});
        dm.universe.forEach((u, i) => {
          m[u.name] = {asset: 100000 + idx * 10000 + i, szDec: u.szDecimals, maxLev: u.maxLeverage, delisted: u.isDelisted, dex: d.name,
                       isolated: !!u.onlyIsolated || /noCross|strictIsolated/.test(u.marginMode || "")};
        });
        dexes.push(d.name);
      } catch {}
    }));
    L.meta = m; L.dexes = dexes.sort();
  }
  async function refresh(full) {
    if (!L.on || !L.info) return;
    if (!L.meta) await loadMeta();
    full = full || L.tick++ % FULL_EVERY === 0;
    const cur = typeof market === "function" && market() ? dexOf(market().name) : "";
    // prices: the main list every time, a builder group every time its market is open and on every full read
    const dexMids = L.dexes.filter(d => full || d === cur);
    const mids = await Promise.all([L.info.allMids(), ...dexMids.map(d => L.info.allMids({dex: d}).catch(() => ({})))]);
    L.mids = Object.assign({}, L.full ? L.mids : {}, ...mids);
    L.full = true;
    if (L.user) {
      const dexStates = L.dexes.filter(d => full || d === cur);
      const jobs = [L.info.clearinghouseState({user: L.user}), ...dexStates.map(d => L.info.clearinghouseState({user: L.user, dex: d}).catch(() => null))];
      if (full) jobs.push(L.info.userFills({user: L.user}), L.info.openOrders({user: L.user}), ...L.dexes.map(d => L.info.openOrders({user: L.user, dex: d}).catch(() => [])));
      const r = await Promise.all(jobs);
      L.states[""] = r[0]; dexStates.forEach((d, i) => { if (r[1 + i]) L.states[d] = r[1 + i]; });
      if (full) {
        const k = 1 + dexStates.length;
        L.fills = (r[k] || []).slice(0, 50);
        L.orders = [].concat(...r.slice(k + 1).map(x => x || []));
      }
      L.state = L.states[""];
    }
    render(); renderSummary();
    if (S.tab === "live") renderBottom();
  }
  L.mid = coin => +L.mids[coin] || NaN;
  L.tm = coin => L.meta && L.meta[coin] && !L.meta[coin].delisted ? L.meta[coin] : null;
  L.maxLev = coin => (L.tm(coin) || {}).maxLev || null;
  L.positions = () => [].concat(...Object.values(L.states).map(s => ((s && s.assetPositions) || []).map(x => x.position))).filter(p => +p.szi !== 0);

  // Hyperliquid's price rule for perps: at most 5 significant figures and 6 - szDecimals decimals
  function hlPrice(px, szDec) {
    let p = +(+px).toPrecision(5);
    const d = Math.max(0, 6 - szDec);
    p = +p.toFixed(d);
    return String(p);
  }
  const hlSize = (sz, szDec) => { const f = 10 ** szDec; return String(Math.floor(sz * f + 1e-9) / f); };

  // ------------------------------------------------------------------ orders
  L.submit = async (body, m) => {
    if (!L.user) return L.connect();
    if (!L.exAgent) return L.enable();
    const t = L.tm(m.name), tag = N().real ? "" : "Testnet: ";
    if (!t) { toast(`${cname(m.name)} isn't on Hyperliquid${N().real ? "" : "'s testnet"}. Pick another market for live trading.`, "error"); return; }
    const mid = L.mid(m.name);
    if (!(mid > 0)) { toast("No Hyperliquid price for this market yet. Try again in a moment.", "error"); return; }
    const lev = Math.min(body.leverage, t.maxLev), cross = !t.isolated;
    const coins = body.unit === "coin" ? body.size : body.size / (body.type === "limit" ? body.price : mid);
    const sz = hlSize(coins, t.szDec);
    if (!(+sz > 0)) { toast("That size is too small for this market.", "error"); return; }
    const isBuy = body.side === "buy";
    const px = body.type === "limit" ? hlPrice(body.price, t.szDec) : hlPrice(mid * (isBuy ? 1 + SLIPPAGE : 1 - SLIPPAGE), t.szDec);
    const order = {a: t.asset, b: isBuy, p: px, s: sz, r: !!body.reduce_only, t: {limit: {tif: body.type === "limit" ? (body.tif || "Gtc") : "Ioc"}}};
    const req = {orders: [order], grouping: "na"}, b = L.builder();
    if (b) req.builder = b;
    try {
      const lk = t.asset + (cross ? "c" : "i");
      if (!body.reduce_only && L.levSet[lk] !== lev) { await L.exAgent.updateLeverage({asset: t.asset, isCross: cross, leverage: lev}); L.levSet[lk] = lev; }
      const r = await L.exAgent.order(req);
      const s = r && r.response && r.response.data && r.response.data.statuses && r.response.data.statuses[0] || {};
      if (s.error) throw new Error(s.error);
      if (s.filled) toast(`${tag}${isBuy ? "Bought" : "Sold"} ${s.filled.totalSz} ${cname(m.name)} at ${fpx(+s.filled.avgPx)}.`, "fill");
      else if (s.resting) toast(`${tag}Limit order placed: ${isBuy ? "buy" : "sell"} ${sz} ${cname(m.name)} at ${fpx(+px)}.`, "fill");
      else toast(`${tag}Order sent.`, "fill");
      if (lev < body.leverage) toast(`Hyperliquid allows up to ${lev}x on ${cname(m.name)}, so the order used ${lev}x.`);
      $("#size").value = ""; renderSummary();
      refresh(true).catch(() => {});
    } catch (e) { const msg = friendly(e, m.name); toast(msg, "error"); if (/trading key/.test(msg)) { setKey(L.net, null); L.agent = L.exAgent = null; render(); } }
  };
  L.closePos = async coin => {
    const p = L.positions().find(x => x.coin === coin); if (!p) return;
    const szi = +p.szi, m = {name: coin};
    if (N().real && !confirm(`Close your ${cname(coin)} position at the market price?`)) return;
    await L.submit({side: szi > 0 ? "sell" : "buy", type: "market", size: Math.abs(szi), unit: "coin", leverage: (p.leverage && p.leverage.value) || 1, reduce_only: true}, m);
  };
  L.cancel = async (coin, oid) => {
    const t = L.tm(coin); if (!t || !L.exAgent) return;
    try { await L.exAgent.cancel({cancels: [{a: t.asset, o: +oid}]}); toast(`${N().real ? "" : "Testnet: "}Order cancelled.`); refresh(true).catch(() => {}); }
    catch (e) { toast(friendly(e), "error"); }
  };

  // ------------------------------------------------------------------ what the page shows
  L.buttonText = m => {
    if (!L.user) return "Connect wallet";
    if (!L.exAgent) return "Enable live trading";
    if (m && !L.tm(m.name)) return `${cname(m.name)} isn't on ${N().real ? "Hyperliquid" : "testnet"}`;
    return `${S.side === "buy" ? "Long" : "Short"} ${m ? cname(m.name) : ""}${N().real ? "" : " on testnet"}`;
  };
  // money free for a new order in this market: its group's balance for builder markets
  L.available = coin => { const s = L.states[coin ? dexOf(coin) : ""]; return s ? +s.withdrawable : null; };
  // the top bar's wallet button: in the Live section the wallet is how you sign in (the Paper section uses email)
  function renderWallet() {
    const box = $("#walletBox"), btn = $("#walletBtn"); if (!box) return;
    box.hidden = !L.enabled();
    btn.className = "btn sm " + (L.user ? "wallet-on" : "primary");
    btn.textContent = L.busy ? "Check your wallet…" : L.user ? short(L.user) : "Connect wallet";
    btn.title = L.user ? "Your wallet" : "Sign in to live trading with your crypto wallet";
    const menu = $("#walletMenu");
    menu.innerHTML = L.user ? `<div class="mono">${esc(L.user)}</div>` +
      (!L.exAgent ? `<button type="button" role="menuitem" data-live="enable">Enable live trading</button>` : "") +
      `<button type="button" role="menuitem" data-live="explorer">View on explorer</button><button type="button" role="menuitem" data-live="disconnect">Disconnect wallet</button>` : "";
  }
  function render() {
    renderWallet();
    const box = $("#liveAcct"); if (!box || box.hidden) return;
    const n = N(), ms = L.state && L.state.marginSummary, b = L.builder();
    let html = `<div class="acct-top"><h2>Live account <span class="net-tag">${n.real ? "Real money" : "Testnet"}</span></h2>${L.user ? `<button class="link-btn" type="button" data-live="disconnect">Disconnect</button>` : ""}</div>`;
    if (!L.user) {
      html += n.real ? `<p class="note">Trade on Hyperliquid with your own wallet and your own USDC. Orders go straight to Hyperliquid; Aureous never holds your funds or keys.</p>`
                     : `<p class="note">Trade on Hyperliquid's test network with your own wallet. Orders are real, the money is test USDC with no value. Aureous never holds your funds or keys.</p>`;
      html += `<button class="btn primary" type="button" data-live="connect"${L.busy ? " disabled" : ""}>${L.busy ? "Waiting for your wallet…" : "Connect wallet"}</button>`;
    } else {
      html += `<div class="live-who"><span class="mono">${esc(short(L.user))}</span><a href="${n.app}/explorer/address/${esc(L.user)}" target="_blank" rel="noopener">View on explorer</a></div>
        <div class="equity">${ms ? usd(+ms.accountValue) : "–"}</div>
        <dl class="kv"><dt>Available</dt><dd>${L.state ? usd(+L.state.withdrawable) : "–"}</dd><dt>Margin used</dt><dd>${ms ? usd(+ms.totalMarginUsed) : "–"}</dd>
        <dt>Position value</dt><dd>${ms ? usd(+ms.totalNtlPos) : "–"}</dd>` +
        L.dexes.map(d => { const s = L.states[d]; return s && +s.marginSummary.accountValue ? `<dt>${esc(d)} balance</dt><dd>${usd(+s.marginSummary.accountValue)}</dd>` : ""; }).join("") +
        `${b ? `<dt>Aureous fee</dt><dd>${feePct(b.f)} per trade</dd>` : ""}</dl>`;
      if (ms && +ms.accountValue === 0 && !L.dexes.some(d => L.states[d] && +L.states[d].marginSummary.accountValue))
        html += n.real ? `<p class="note">No USDC on Hyperliquid yet. <a href="${n.app}/portfolio" target="_blank" rel="noopener">Deposit on Hyperliquid</a>, then come back.</p>`
                       : `<p class="note">No test USDC yet. Claim some from <a href="${n.app}/drip" target="_blank" rel="noopener">Hyperliquid's testnet faucet</a>, then come back.</p>`;
      if (!L.exAgent) html += `<p class="note">One-time setup: your wallet approves a trading key for this browser${b ? " and the Aureous fee" : ""}. The key can place trades but can never withdraw.</p>
        <button class="btn primary" type="button" data-live="enable"${L.busy ? " disabled" : ""}>${L.busy ? "Check your wallet…" : "Enable live trading"}</button>`;
    }
    if (L.err) html += `<p class="note warn">${esc(L.err)}</p>`;
    box.innerHTML = html;
  }
  L.renderBottom = v => {
    if (!L.user) { v.innerHTML = `<div class="empty">Connect a wallet to see your live ${N().real ? "" : "testnet "}positions.</div>`; return; }
    const pos = L.positions();
    let html = `<h4 class="live-h">Positions</h4>`;
    html += pos.length ? `<table><thead><tr><th>Market</th><th>Side</th><th>Size</th><th>Value</th><th>Entry</th><th>PnL (ROE)</th><th>Liq. price</th><th></th></tr></thead><tbody>` +
      pos.map(p => `<tr><td>${esc(cname(p.coin))}</td><td class="${+p.szi > 0 ? "up" : "down"}">${+p.szi > 0 ? "Long" : "Short"} ${p.leverage ? p.leverage.value + "x" : ""}</td><td>${Math.abs(+p.szi)}</td>
        <td>${usd(+p.positionValue)}</td><td>${fpx(+p.entryPx)}</td><td class="${cls(+p.unrealizedPnl)}">${sgnUsd(+p.unrealizedPnl)} (${pct(+p.returnOnEquity, 1)})</td>
        <td>${p.liquidationPx ? fpx(+p.liquidationPx) : "None"}</td>
        <td><span class="act"><button data-live="close" data-coin="${esc(p.coin)}">Close</button></span></td></tr>`).join("") + `</tbody></table>`
      : `<div class="empty">No live positions.</div>`;
    html += `<h4 class="live-h">Open orders</h4>` + (L.orders.length ? `<table><thead><tr><th>Market</th><th>Side</th><th>Size</th><th>Price</th><th>Placed</th><th></th></tr></thead><tbody>` +
      L.orders.map(o => `<tr><td>${esc(cname(o.coin))}</td><td class="${o.side === "B" ? "up" : "down"}">${o.side === "B" ? "Buy" : "Sell"}</td><td>${o.sz}</td><td>${fpx(+o.limitPx)}</td><td>${tstr(o.timestamp)}</td>
        <td><span class="act"><button data-live="cancel" data-coin="${esc(o.coin)}" data-oid="${o.oid}">Cancel</button></span></td></tr>`).join("") + `</tbody></table>` : `<div class="empty">No open orders.</div>`);
    html += `<h4 class="live-h">Recent fills</h4>` + (L.fills.length ? `<table><thead><tr><th>Time</th><th>Market</th><th>Side</th><th>Size</th><th>Price</th><th>Fee</th><th>Closed PnL</th></tr></thead><tbody>` +
      L.fills.map(f => `<tr><td>${tstr(f.time)}</td><td>${esc(cname(f.coin))}</td><td class="${f.side === "B" ? "up" : "down"}">${esc(f.dir || (f.side === "B" ? "Buy" : "Sell"))}</td><td>${f.sz}</td><td>${fpx(+f.px)}</td>
        <td>${usd(+f.fee + (+f.builderFee || 0))}</td><td class="${cls(+f.closedPnl)}">${+f.closedPnl ? sgnUsd(+f.closedPnl) : "–"}</td></tr>`).join("") + `</tbody></table>` : `<div class="empty">No fills yet.</div>`);
    v.innerHTML = html;
  };

  // ------------------------------------------------------------------ events
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-live]"); if (!b) return;
    const a = b.dataset.live;
    if (b.closest("#walletMenu")) $("#walletMenu").hidden = true;
    if (a === "connect") L.connect(); else if (a === "enable") L.enable(); else if (a === "disconnect") L.disconnect();
    else if (a === "explorer") window.open(`${N().app}/explorer/address/${L.user}`, "_blank", "noopener");
    else if (a === "close") L.closePos(b.dataset.coin); else if (a === "cancel") L.cancel(b.dataset.coin, b.dataset.oid);
  });
  $("#walletBtn").addEventListener("click", e => {
    e.stopPropagation();
    if (!L.user) { if (!L.on) setMode(true); L.connect(); return; }
    const m = $("#walletMenu"); m.hidden = !m.hidden;
  });
  document.addEventListener("click", e => { if (!e.target.closest("#walletBox")) $("#walletMenu").hidden = true; });
  $("#modeSwitch").addEventListener("click", e => {
    const b = e.target.closest("[data-mode]"); if (!b) return;
    const live = b.dataset.mode === "live"; if (live !== L.on) setMode(live);
  });
})();
