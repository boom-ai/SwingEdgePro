// Deterministic synthetic market: used by tests and demo mode only. NEVER presented as real data.
export function rng(seed = 1) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = r => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const SECT = ['Banks', 'IT', 'Pharma', 'Auto', 'Metals', 'FMCG', 'Energy', 'Capital Goods', 'Realty', 'Chemicals'];
export function makeUniverse(n = 300, seed = 7, days = 260, { bias = 1.0 } = {}) { // bias > 0: mostly-uptrending synthetic market (demo/tests); bias < 0: weak market
  const r = rng(seed), out = [];
  for (let i = 0; i < n; i++) {
    const price0 = 40 + r() * 2500, drift = (r() - 0.45 + bias) * 0.0012, vol = 0.012 + r() * 0.02; let p = price0; const daily = [];
    for (let d = 0; d < days; d++) { const o = p, ret = drift + vol * gauss(r), c = Math.max(5, o * (1 + ret)), h = Math.max(o, c) * (1 + r() * vol * 0.6), l = Math.min(o, c) * (1 - r() * vol * 0.6); daily.push({ t: d, o, h, l, c, v: Math.round((2e5 + r() * 3e6) * (1 + Math.abs(ret) * 20)) }); p = c; }
    const sym = 'SYM' + String(i).padStart(4, '0');
    out.push({ symbol: sym, name: sym, sector: SECT[i % SECT.length], daily, delivPct: 25 + r() * 55, fund: { pe: 8 + r() * 60, sectorPe: 25, pb: 1 + r() * 8, sectorPb: 3.5, roe: 4 + r() * 30, epsGrowth: -10 + r() * 50 }, flows: { fiiNet: (r() - 0.5) * 400, diiNet: (r() - 0.5) * 400, bulkBuy: r() < 0.05, promoterChg: 0 }, news: { score: (r() - 0.5) * 1.2 } });
  }
  return out;
}
export function openingBars(stock, r) { const c0 = stock.daily[stock.daily.length - 1].c; let p = c0 * (1 + (r() - 0.5) * 0.012); const bars = []; for (let i = 0; i < 3; i++) { const o = p, c = o * (1 + (r() - 0.48) * 0.004); bars.push({ t: i, o, h: Math.max(o, c) * 1.0008, l: Math.min(o, c) * 0.9992, c, v: 1e5 * (1 + r()) }); p = c; } return bars; }
