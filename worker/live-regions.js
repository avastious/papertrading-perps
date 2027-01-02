// Live trading (Aureous as a Hyperliquid frontend): the networks the owner can pick, and where it's never offered.
// Hyperliquid's own terms exclude the United States, Ontario (Canada) and sanctioned countries and regions, so visitors
// there get paper trading only. Cloudflare tells the server each visitor's country and region.
export const LIVE_NETS = ["off", "testnet", "mainnet"];
const BLOCKED = new Set(["US", "CU", "IR", "KP", "SY", "RU", "BY"]);
const BLOCKED_REGIONS = new Set(["CA-ON", "UA-43", "UA-40", "UA-14", "UA-09"]);   // Ontario; Crimea, Sevastopol, Donetsk, Luhansk

export function liveBlocked({country, region} = {}) {
  if (!country) return false;
  return BLOCKED.has(country) || BLOCKED_REGIONS.has(`${country}-${region || ""}`);
}
// on a reply to a visitor in a blocked place, hide live trading
export function hideLive(r, where) {
  if (r && r.config && r.config.live && r.config.live !== "off" && liveBlocked(where)) r.config = {...r.config, live: "blocked"};
  if (r && r.live && r.over_cap !== undefined && r.live !== "off" && liveBlocked(where)) r.live = "blocked";     // /api/config itself
  return r;
}
