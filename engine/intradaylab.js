// Intraday strategy lab: replays the app's intraday logic on real 15-minute history, day by day, with no look-ahead.
// 09:15–09:30 bar = the opening quote the app sees at 09:30; decision at 09:30 close; entry = that price; exits on later bars,
// stop first on same-bar ties; anything open is exited at the 15:00 bar's open. Costs: 0.08% + 0.03%/side slippage.
import { buildCandidates, marketBreadth } from './candidates.js'; import { select, regime, MAX_GAP } from './selector.js';
import { Brain, PRIORS } from './learner.js'; import { FACTOR_NAMES } from './factors.js'; import { levels, DAY_END } from './risk.js';
import { mulberry32, neweyWestSE } from './stats.js';
const COST = 0.0008 + 2 * 0.0003, istDay = t => new Date(t).toISOString().slice(0, 10), hm = t => { const d = new Date(t); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
// bars15: Map symbol -> 15-min bars (IST wall clock). daily: Map symbol -> daily bars {t(UTC midnight of date),o,h,l,c,v}. stocks: [{symbol,name,sector,turnover}]
export function groupDays(bars) { const g = new Map(); for (const b of bars) { const d = istDay(b.t); if (!g.has(d)) g.set(d, []); g.get(d).push(b); } for (const a of g.values()) a.sort((x, y) => x.t - y.t); return g; }
export function simulate(day, p) { // p: {buy, stop, target}; day: that day's 15-min bars, [0] = 09:15 bar
  const risk = p.buy - p.stop, tgt = p.target ?? Infinity; if (!(risk > 0)) return null;
  for (let j = 1; j < day.length; j++) { const b = day[j];
    if (hm(b.t) >= DAY_END) return fin(b.o); if (b.l <= p.stop) return fin(b.o < p.stop ? b.o : p.stop); if (b.h >= tgt) return fin(b.o > tgt ? b.o : tgt); }
  return fin(day.at(-1).c);
  function fin(x) { return (x - p.buy) / risk - (p.buy * COST) / risk; }
}
// Pre-registered grid (6 combos): two selection rules x three level sets. Bar is raised for the number of combos tried (t >= 2.4).
export const LAB_LEVELS = { 'current 0.4/0.85 ATR': [0.4, 0.85], 'wider 0.8/1.6 ATR': [0.8, 1.6], '1 ATR stop, exit 3 pm': [1.0, null] };
export const LAB_RULES = ['app picks', 'opening-range rule'];
export const T_BAR = 2.4;
// Same selection used by the lab and the live app.
export function pickIntraday(rule, cands, brain, { regimeOk = true, lv = null, maxPicks = 5 } = {}) {
  if (rule === 'opening-range rule') { if (!regimeOk) return []; return cands.filter(c => c.x.orb > 0.5 && !(c.gap >= MAX_GAP) && c.x.gapQuality > 0 && c.x.trend > 0).sort((a, b) => b.x.orb - a.x.orb).slice(0, maxPicks).map(c => ({ symbol: c.symbol, name: c.name, kind: 'INTRADAY', x: c.x, p: c.x.orb, ...levels('INTRADAY', c.price, c.atr, c.daily, lv) })).filter(p => p.stop < p.buy); }
  return select('INTRADAY', cands, brain, { regimeOk, levelsOverride: lv });
}
export function runLab({ stocks, daily, bars15, seed = 5, maxPicks = 5, log = () => {} }) {
  const days = new Map(); for (const [sym, bars] of bars15) for (const [d, arr] of groupDays(bars)) { if (!arr.length || hm(arr[0].t) !== 555) continue; if (!days.has(d)) days.set(d, new Map()); days.get(d).set(sym, arr); }
  const dates = [...days.keys()].sort(), rnd = mulberry32(seed), S = {}, daily$ = {}, fixed = new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY });
  const add = (name, d, R) => { (S[name] ??= []).push({ d, R }); (daily$[name] ??= {})[d] = (daily$[name][d] ?? 0) + R; };
  for (const d of dates) {
    const dayMap = days.get(d), cut = Date.parse(d + 'T00:00:00Z'), quotes = new Map(), uni = [];
    for (const s of stocks) { const db = daily.get(s.symbol), ib = dayMap.get(s.symbol); if (!db || !ib) continue; const prev = db.filter(b => b.t < cut); if (prev.length < 60) continue;
      uni.push({ ...s, daily: prev }); const b0 = ib[0]; quotes.set(s.symbol, { o: b0.o, h: b0.h, l: b0.l, c: b0.c }); }
    if (uni.length < 10) continue;
    const mkt = marketBreadth(uni), cands = buildCandidates(uni, 'INTRADAY', { mkt, quotes }), ok = regime(mkt), liq = cands.filter(c => c.turnover >= 10e7), rp = [];
    while (rp.length < Math.min(maxPicks, liq.length)) { const c = liq[Math.floor(rnd() * liq.length)]; if (!rp.includes(c)) rp.push(c); }
    for (const [lvName, lv] of Object.entries(LAB_LEVELS)) {
      for (const rule of LAB_RULES) for (const p of pickIntraday(rule, cands, fixed, { regimeOk: ok, lv, maxPicks })) { const R = simulate(dayMap.get(p.symbol), p); if (R != null) add(`${rule} | ${lvName}`, d, R); }
      for (const c of rp) { const R = simulate(dayMap.get(c.symbol), levels('INTRADAY', c.price, c.atr, c.daily, lv)); if (R != null) add(`random | ${lvName}`, d, R); }
    }
    log(`day ${d}`);
  }
  const out = { from: dates[0], to: dates.at(-1), days: dates.length, symbols: stocks.length, tBar: T_BAR, results: {} };
  for (const [name, tr] of Object.entries(S)) {
    const Rs = tr.map(x => x.R), n = Rs.length, mean = n ? Rs.reduce((a, b) => a + b, 0) / n : 0, gw = Rs.filter(r => r > 0).reduce((a, b) => a + b, 0), gl = -Rs.filter(r => r < 0).reduce((a, b) => a + b, 0);
    const ser = dates.map(d => daily$[name]?.[d] ?? 0), se = neweyWestSE(ser, 5), m = ser.reduce((a, b) => a + b, 0) / (ser.length || 1);
    const half = dates[Math.floor(dates.length / 2)], avg = a => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : null);
    out.results[name] = { trades: n, meanR: +mean.toFixed(3), win: n ? +(Rs.filter(r => r > 0).length / n).toFixed(3) : 0, pf: gl ? +(gw / gl).toFixed(2) : null, tStat: se > 0 ? +(m / se).toFixed(2) : 0, firstHalf: avg(tr.filter(x => x.d < half).map(x => x.R)), secondHalf: avg(tr.filter(x => x.d >= half).map(x => x.R)) };
  }
  const pass = Object.entries(out.results).filter(([k, v]) => !k.startsWith('random') && v.trades >= 150 && v.tStat >= T_BAR && v.firstHalf > 0 && v.secondHalf > 0 && v.meanR > (out.results['random | ' + k.split(' | ')[1]]?.meanR ?? 0)).sort((a, b) => b[1].tStat - a[1].tStat);
  if (pass.length) { const [k, v] = pass[0], [rule, lvName] = k.split(' | '); out.recommended = { rule, levels: LAB_LEVELS[lvName], levelsName: lvName };
    out.verdict = `"${rule}" with ${lvName} passes (t ${v.tStat}, positive in both halves, beats random). The app now uses it, still as paper trades first.`; }
  else out.verdict = `No intraday setting shows a reliable edge (needs t ≥ ${T_BAR} for 6 combos tried, positive in both halves, better than random). Intraday and F&O stay paused.`;
  return out;
}
