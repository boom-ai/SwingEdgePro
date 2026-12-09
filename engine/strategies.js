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
