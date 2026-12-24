// Turns scored candidates into a short, concrete list. Never pads: fewer picks beats weak picks.
import { levels } from './risk.js'; import { RULES, LEVELS, GATE, breadthOf, DEFAULT_STRATEGY } from './strategies.js';
export let lastSwingBreadth = null; // share of liquid stocks in uptrends at the last swing selection (shown in the app when swing stands aside)
export const LIMITS = { INTRADAY: { n: 5, minTurnover: 10e7, atrPct: [0.012, 0.06] }, SWING: { n: 5, minTurnover: 5e7, atrPct: [0.012, 0.07] } };
// Buying stocks that opened 3%+ up lost money from open to close in every year from 2011 to 2026 (tools/intratest.mjs), so day trades never chase them.
export const MAX_GAP = 0.03;
export function select(kind, cands, brain, { regimeOk = true, minEdge = 0.03, maxPerSector = 2, strategy = DEFAULT_STRATEGY, levelsOverride = null } = {}) {
  const L = LIMITS[kind]; if (!regimeOk) return [];
  const liquid = cands.filter(c => c.price >= 20 && c.turnover >= L.minTurnover && c.atrPct >= L.atrPct[0] && c.atrPct <= L.atrPct[1] && !c.restricted);
  let ok;
  const lvMult = kind === 'SWING' ? LEVELS[strategy.levels] ?? LEVELS.B : levelsOverride;
  if (kind === 'SWING') {
    // The active strategy comes from the nightly walk-forward research (state/strategy.json); see engine/strategies.js.
    const breadth = breadthOf(liquid); lastSwingBreadth = breadth;
    if (strategy.gate && breadth < GATE) return []; // weak tape: under half of liquid stocks in uptrends
    const R = RULES[strategy.rule];
    ok = R ? liquid.filter(c => R.filter(c.x)).map(c => ({ c, p: R.score(c.x), edge: 1 })).sort((a, b) => b.p - a.p)
      : liquid.map(c => ({ c, p: brain.score(c.x), edge: brain.edge(c.x) })).filter(s => s.edge >= minEdge).sort((a, b) => b.p - a.p); // 'learner'
  } else ok = liquid.filter(c => c.coverage >= 0.35 && !(c.gap >= MAX_GAP)).map(c => ({ c, p: brain.score(c.x), edge: brain.edge(c.x) })).filter(s => s.edge >= minEdge).sort((a, b) => b.p - a.p);
  const bySector = {}, out = [];
  for (const s of ok) {
    if (s.c.sector && s.c.sector !== 'NA' && (bySector[s.c.sector] ?? 0) >= maxPerSector) continue; // unknown sector: no cap (otherwise every unmapped stock shares one bucket)
    const lv = levels(kind, s.c.price, s.c.atr, s.c.daily, lvMult); if (lv.stop >= lv.buy || (lv.target != null && (lv.rr < 1.8 || lv.target <= lv.buy))) continue;
    bySector[s.c.sector] = (bySector[s.c.sector] ?? 0) + 1; out.push({ symbol: s.c.symbol, name: s.c.name, kind, ...lv, p: s.p, x: s.c.x, ...(kind === 'SWING' && lvMult ? { hold: lvMult[2] } : {}) });
    if (out.length >= L.n) break;
  }
  return out;
}
export function regime(mkt) { return !(mkt && mkt.breadth < 0.35); } // stand aside when <35% of stocks are above their 50-day EMA
