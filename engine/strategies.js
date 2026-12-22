// Swing stock-selection rules, shared by the nightly walk-forward research (tools/research.mjs) and the live app/tracker,
// so the rule the research validates is exactly the rule that picks stocks.
export const RULES = {
  'momentum leaders': { filter: x => x.trend >= 0.5 && x.momentum > 0, score: x => x.relStrength + x.momentum },
  'breakout + volume': { filter: x => x.trend >= 0.5 && x.breakout > 0.2 && x.volSurge > 0.2, score: x => x.breakout + x.volSurge },
  'trend pullback': { filter: x => x.trend >= 0.75 && x.momentum > 0 && x.macdHist < 0, score: x => x.relStrength },
};
// Level settings: [stop ATR, target ATR, max holding sessions].
export const LEVELS = { A: [1.4, 3.0, 6], B: [1.0, 2.0, 6], C: [1.4, 3.0, 10], D: [2.0, 4.0, 10], E: [1.0, 3.0, 10], F: [1.5, 2.5, 4] };
// Market gate: share of liquid candidates in uptrends.
export const breadthOf = list => (list.length ? list.filter(c => (c.x ?? c).trend > 0).length / list.length : 0);
export const GATE = 0.5;
// The research-validated default (Dec 2026 run). The nightly job may replace it via state/strategy.json -> brain.json.
export const DEFAULT_STRATEGY = { rule: 'momentum leaders', levels: 'B', gate: true };
// ---------- v2 rules for the strict validator (tools/validate.mjs) ----------
// Each rule: score(f, ctx) -> finite number if the stock qualifies on that day, else null. Causal: f = one stock's features at the signal close,
// ctx = that day's cross-section. f carries: all engine/features2.js fields at the bar, c, pct61 (liquid-universe percentile of mom61, 0..1), indTop (sector in top-3 by 6-1 momentum).
// ctx carries: mktR20 (equal-weight index 20d return), leaderR5q20 (20th percentile of r5 among liquid stocks with pct61>=0.7).
const ok = x => x === x && x !== Infinity && x !== -Infinity;
export const RULES2 = {
  'momentum leaders': (f, ctx) => (f.c > f.ema50 && f.ema50 > f.ema200 && f.r20 > 0) ? (f.r20 - (ctx.mktR20 || 0)) + f.r20 : null,
  'near 52w high': f => f.nh >= 0.95 && ok(f.mom61) ? f.nh + 1e-4 * Math.tanh(f.mom61) : null,
  'momentum 6-1': f => f.pct61 >= 0.8 && f.vol60 > 0 ? f.mom61 / f.vol60 : null,
  'industry momentum': f => f.indTop && f.pct61 >= 0.7 ? f.mom61 : null,
  'pullback in leaders': (f, ctx) => f.c > f.sma200 && f.pct61 >= 0.7 && f.r5 <= ctx.leaderR5q20 && f.volRatio < 1 ? -f.r5 : null,
  'C1 leader near highs': f => f.nh >= 0.95 && f.pct61 >= 0.8 && (!ok(f.dz) || f.dz > 0) ? f.nh + f.pct61 : null,
  // --- added 2026-12-22, written down BEFORE being run on repaired data ---
  // D1 results drift: big gap-and-hold on heavy volume in an uptrend (post-earnings drift; the best-documented multi-day anomaly). Price/volume proxy, as filing dates are not in the data.
  'D1 results drift': f => f.gapUp >= 0.03 && f.dayRet >= 0.05 && f.dayRet < 0.18 && f.clv >= 0.6 && f.volRatio >= 3 && f.c > f.sma200 ? f.dayRet / (f.atr14 / f.c) : null,
  // D2 smooth momentum: strong 6-1 momentum earned through many small up days, near highs, ranked by return per unit of risk.
  'D2 smooth momentum': f => f.pct61 >= 0.8 && f.nh >= 0.9 && f.smooth >= 0.05 && f.vol60 > 0 && f.c > f.sma50 ? f.mom61 / f.vol60 * (1 + f.smooth) : null,
  'C3 squeeze breakout': f => f.nh >= 0.90 && f.atrRatio < 0.7 && f.c > f.hi20prev && f.volRatio > 1.5 ? f.volRatio : null,
};
export const RULE_NAMES = Object.keys(RULES2);
// Levels incl. 'T': time exit only (after 10 sessions) with a 2 ATR protective stop. Target ATR null = no target.
// 'T6': same with a 6-session exit. 'W': wide 3 ATR stop trailed from the highest close, up to 30 sessions (let winners run, fewer round trips).
export const LEVELS_V2 = { ...LEVELS, T: [2, null, 10], T6: [2, null, 6], W: [3, null, 30, 3] };
// Market gates evaluated at the signal close. m = {idx, sma200, breadth50, ew24m, ew21d}.
export const GATES = ['none', 'breadth', 'trend'];
export function gateOn(gate, m) {
  if (gate === 'none') return true;
  if (gate === 'breadth') return m.breadth50 >= 0.5;
  if (gate === 'trend') return m.idx > m.sma200 && m.breadth50 >= 0.5 && !(m.ew24m < 0 && m.ew21d > 0.08); // OFF in a crash-rebound state; when ew24m is NaN (<504 sessions of history) the clause is ignored, so only EW>SMA200 & breadth>=0.5 apply
  return true;
}
export const normGate = g => g === true ? 'breadth' : g === false || g == null ? 'none' : g; // legacy boolean gate -> v2 name
