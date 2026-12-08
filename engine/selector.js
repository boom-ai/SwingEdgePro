// Turns scored candidates into a short, concrete list. Never pads: fewer picks beats weak picks.
import { levels } from './risk.js';
export let lastSwingBreadth = null; // share of liquid stocks in uptrends at the last swing selection (shown in the app when swing stands aside)
export const LIMITS = { INTRADAY: { n: 5, minTurnover: 10e7, atrPct: [0.012, 0.06] }, SWING: { n: 5, minTurnover: 5e7, atrPct: [0.012, 0.07] } };
export function select(kind, cands, brain, { regimeOk = true, minEdge = 0.03, maxPerSector = 2 } = {}) {
  const L = LIMITS[kind]; if (!regimeOk) return [];
  const liquid = cands.filter(c => c.price >= 20 && c.turnover >= L.minTurnover && c.atrPct >= L.atrPct[0] && c.atrPct <= L.atrPct[1] && !c.restricted);
  let ok;
  if (kind === 'SWING') {
    // Chosen by 5-year walk-forward research (tools/research.mjs, state/research.json): "momentum leaders + market gate" was the only
    // method flat-to-positive in-sample and positive out-of-sample; the learner-ranked list lost money out-of-sample, so it no longer ranks swing picks.
    const breadth = liquid.length ? liquid.filter(c => c.x.trend > 0).length / liquid.length : 0; lastSwingBreadth = breadth;
    if (breadth < 0.5) return []; // weak tape: under half of liquid stocks in uptrends
    ok = liquid.filter(c => c.x.trend >= 0.5 && c.x.momentum > 0).map(c => ({ c, p: c.x.relStrength + c.x.momentum, edge: 1 })).sort((a, b) => b.p - a.p);
  } else ok = liquid.filter(c => c.coverage >= 0.35).map(c => ({ c, p: brain.score(c.x), edge: brain.edge(c.x) })).filter(s => s.edge >= minEdge).sort((a, b) => b.p - a.p);
  const bySector = {}, out = [];
  for (const s of ok) {
    if (s.c.sector && s.c.sector !== 'NA' && (bySector[s.c.sector] ?? 0) >= maxPerSector) continue; // unknown sector: no cap (otherwise every unmapped stock shares one bucket)
    const lv = levels(kind, s.c.price, s.c.atr, s.c.daily); if (lv.rr < 1.8 || lv.target <= lv.buy || lv.stop >= lv.buy) continue;
    bySector[s.c.sector] = (bySector[s.c.sector] ?? 0) + 1; out.push({ symbol: s.c.symbol, name: s.c.name, kind, ...lv, p: s.p, x: s.c.x });
    if (out.length >= L.n) break;
  }
  return out;
}
export function regime(mkt) { return !(mkt && mkt.breadth < 0.35); } // stand aside when <35% of stocks are above their 50-day EMA
