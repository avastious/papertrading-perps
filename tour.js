// A short first-visit tour: five pop-ups that point at the market picker, the size box, leverage, Long/Short and the
// tabs under the chart. Shown once per browser (aureous.toured), and any time from the "Tour" link or #tour.
(function () {
  "use strict";
  const STEPS = [
    {at: "#coinBtn", title: "Pick a market", text: "Bitcoin and hundreds of other coins, plus stocks like Nvidia and Apple, the S&P 500, gold and oil. Prices are live from Hyperliquid."},
    {at: "#size", box: ".field", title: "Choose how much to put in", text: "This is your margin: the part of your $10,000 of paper money that backs the trade. The 10% to Max buttons fill it in for you."},
    {at: "#levChips", box: ".field", title: "Pick your leverage", text: "Leverage multiplies your margin: $1,000 at 10x is a $10,000 position. Gains and losses grow with it, and the higher it is, the closer you are to being liquidated."},
    {at: ".ticket .seg", title: "Long or short", text: "Long if you think the price will rise, Short if you think it will fall. Tick \"Take profit / stop loss\" to close the trade automatically at a price you choose."},
    {at: "#btabs", title: "Follow your trades", text: "Your open positions, history and Journal are here, with the Leaderboard: everyone starts with $10,000, and each month the best three win a trophy."},
  ];
  let i = 0, on = false, pop = null, ring = null;

  function build() {
    document.body.insertAdjacentHTML("beforeend", `<div class="tour-ring" id="tourRing" hidden></div>
      <div class="tour-pop" id="tourPop" role="dialog" aria-live="polite" aria-labelledby="tourTitle" hidden>
        <div class="tour-step" id="tourStep"></div><b id="tourTitle"></b><p id="tourText"></p>
        <div class="tour-btns"><button type="button" class="link-btn" id="tourSkip">Skip tour</button><span class="grow"></span>
          <button type="button" class="btn sm" id="tourBack">Back</button><button type="button" class="btn sm primary" id="tourNext">Next</button></div></div>`);
    pop = $("#tourPop"); ring = $("#tourRing");
    $("#tourNext").addEventListener("click", () => go(i + 1));
    $("#tourBack").addEventListener("click", () => go(i - 1));
    $("#tourSkip").addEventListener("click", end);
    document.addEventListener("keydown", e => { if (on && e.key === "Escape") end(); });
    window.addEventListener("resize", () => on && place());
    window.addEventListener("scroll", () => on && place(), true);
  }
  function target() {
    const s = STEPS[i], el = document.querySelector(s.at);
    return el && s.box ? el.closest(s.box) || el : el;
  }
  function place() {
    const el = target(); if (!el) return;
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(ring.style, {left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px"});
    const w = Math.min(320, innerWidth - 24), h = pop.offsetHeight;
    let top = r.bottom + 14, left = Math.min(Math.max(12, r.left), innerWidth - w - 12);
    if (top + h > innerHeight - 12) top = r.top - h - 14;                 // no room below: above it
    if (top < 12) { top = Math.max(12, Math.min(innerHeight - h - 12, r.top + 12)); left = Math.min(Math.max(12, r.right + 14), innerWidth - w - 12); }
    Object.assign(pop.style, {left: left + "px", top: top + "px", width: w + "px"});
  }
  function go(n) {
    if (n < 0) return;
    if (n >= STEPS.length) { end(); return; }
    i = n;
    const el = target();
    if (!el || !el.offsetParent) { go(n + 1); return; }                  // a part that's hidden on this screen: skip it
    $("#tourStep").textContent = `${i + 1} of ${STEPS.length}`;
    $("#tourTitle").textContent = STEPS[i].title; $("#tourText").textContent = STEPS[i].text;
    $("#tourBack").hidden = i === 0; $("#tourNext").textContent = i === STEPS.length - 1 ? "Start trading" : "Next";
    pop.hidden = false; ring.hidden = false;
    el.scrollIntoView({block: "center", behavior: "smooth"});
    place(); setTimeout(place, 350);
    $("#tourNext").focus({preventScroll: true});
  }
  function start() {
    if (!pop) build();
    if (document.querySelector("dialog[open]")) return;
    on = true; store.set("toured", true); go(0);
  }
  function end() {
    on = false; store.set("toured", true);
    if (pop) { pop.hidden = true; ring.hidden = true; }
    if (location.hash === "#tour") history.replaceState(null, "", location.pathname + location.search);
  }
  window.AureousTour = {start, end};
  document.addEventListener("click", e => { const t = e.target.closest("[data-tour]"); if (t) { e.preventDefault(); start(); } });
  window.addEventListener("hashchange", () => { if (location.hash === "#tour") start(); });
  // first visit: once the page has its prices
  setTimeout(() => { if (location.hash === "#tour" || !store.get("toured", false)) start(); }, 2500);
})();
