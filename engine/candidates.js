// Shared by the app and the server tracker: universe -> scored-ready candidates. Intraday needs REAL intraday bars; never fabricated in live mode.
import { computeFactors } from './factors.js'; import { openingBars } from './sim.js'; import { ema, roc, last } from './indicators.js';
export function suspectGaps(bars, lim = 0.25) { const g = []; for (let i = 1; i < bars.length; i++) if (Math.abs(bars[i].c / bars[i - 1].c - 1) > lim) g.push(i); return g; } // splits/bonuses in unadjusted data look like crashes
export function marketBreadth(stocks) {
  let above = 0, n = 0; const rets = [];
  for (const s of stocks) { const c = s.daily.map(b => b.c); if (c.length < 60) continue; n++; if (last(c) > last(ema(c, 50))) above++; const r = roc(c, 20); if (Number.isFinite(r)) rets.push(r); }
  rets.sort((a, b) => a - b); return { breadth: n ? above / n : 1, ret20: rets.length ? rets[Math.floor(rets.length / 2)] : 0, n };
}
export function buildCandidates(uni, kind, { mkt = { ret20: 0 }, synth = null } = {}) {
  return uni.map(s => {
    const win = s.daily.slice(-260); if (suspectGaps(win).length) return null;
    let intraday = null; if (kind === 'INTRADAY') { intraday = s.intraday ?? (synth ? openingBars(s, synth) : null); if (!intraday) return null; }
    const f = computeFactors({ daily: win, fund: s.fund, flows: s.flows, news: s.news, delivPct: s.delivPct, mkt, intraday }); if (!Number.isFinite(f.atr)) return null;
    const price = intraday ? intraday[intraday.length - 1].c : f.price;
    return { symbol: s.symbol, name: s.name, sector: s.sector ?? 'NA', daily: win, x: f.x, atr: f.atr, atrPct: f.atr / price, price, coverage: f.coverage, turnover: s.turnover ?? win.slice(-20).reduce((a, b) => a + b.v * b.c, 0) / 20, restricted: s.restricted };
  }).filter(Boolean);
}
