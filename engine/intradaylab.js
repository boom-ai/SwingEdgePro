// Intraday strategy lab: replays the app's intraday logic on real 15-minute history, day by day, with no look-ahead.
// 09:15–09:30 bar = the opening quote the app sees at 09:30; decision at 09:30 close; entry = that price; exits on later bars,
// stop first on same-bar ties; anything open is exited at the 15:15 bar's open. Costs: 0.08% + 0.03%/side slippage.
import { buildCandidates, marketBreadth } from './candidates.js'; import { select, regime } from './selector.js';
import { Brain, PRIORS } from './learner.js'; import { FACTOR_NAMES } from './factors.js'; import { levels } from './risk.js';
import { mulberry32, neweyWestSE } from './stats.js';
const COST = 0.0008 + 2 * 0.0003, istDay = t => new Date(t).toISOString().slice(0, 10), hm = t => { const d = new Date(t); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
// bars15: Map symbol -> 15-min bars (IST wall clock). daily: Map symbol -> daily bars {t(UTC midnight of date),o,h,l,c,v}. stocks: [{symbol,name,sector,turnover}]
export function groupDays(bars) { const g = new Map(); for (const b of bars) { const d = istDay(b.t); if (!g.has(d)) g.set(d, []); g.get(d).push(b); } for (const a of g.values()) a.sort((x, y) => x.t - y.t); return g; }
export function simulate(day, p) { // p: {buy, stop, target}; day: that day's 15-min bars, [0] = 09:15 bar
  const risk = p.buy - p.stop; if (!(risk > 0)) return null;
  for (let j = 1; j < day.length; j++) { const b = day[j];
    if (hm(b.t) >= 915) return fin(b.o); if (b.l <= p.stop) return fin(b.o < p.stop ? b.o : p.stop); if (b.h >= p.target) return fin(b.o > p.target ? b.o : p.target); }
  return fin(day.at(-1).c);
  function fin(x) { return (x - p.buy) / risk - (p.buy * COST) / risk; }
}
export function runLab({ stocks, daily, bars15, seed = 5, maxPicks = 5, log = () => {} }) {
  const days = new Map(); for (const [sym, bars] of bars15) for (const [d, arr] of groupDays(bars)) { if (!arr.length || hm(arr[0].t) !== 555) continue; if (!days.has(d)) days.set(d, new Map()); days.get(d).set(sym, arr); }
  const dates = [...days.keys()].sort(), rnd = mulberry32(seed);
  const S = { 'app today (fixed priors)': [], 'learner (learns day by day)': [], 'opening-range strength rule': [], 'random liquid stocks': [] }, daily$ = {};
  const learner = new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY }), fixed = new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY }); let pending = [];
  for (const d of dates) {
    const dayMap = days.get(d), cut = Date.parse(d + 'T00:00:00Z'), quotes = new Map(), uni = [];
    for (const s of stocks) { const db = daily.get(s.symbol), ib = dayMap.get(s.symbol); if (!db || !ib) continue; const prev = db.filter(b => b.t < cut); if (prev.length < 60) continue;
      uni.push({ ...s, daily: prev }); const b0 = ib[0]; quotes.set(s.symbol, { o: b0.o, h: b0.h, l: b0.l, c: b0.c }); }
    if (uni.length < 10) continue;
    for (const q of pending) learner.observe(q.x, q.R); pending = []; learner.tryPromote(cut); // yesterday's outcomes only
    const mkt = marketBreadth(uni), cands = buildCandidates(uni, 'INTRADAY', { mkt, quotes }), ok = regime(mkt);
    const run = (name, picks) => { for (const p of picks) { const R = simulate(dayMap.get(p.symbol), p); if (R == null) continue; S[name].push({ d, R, sym: p.symbol }); (daily$[name] ??= {})[d] = ((daily$[name] ?? {})[d] ?? 0) + R; } };
    run('app today (fixed priors)', select('INTRADAY', cands, fixed, { regimeOk: ok }));
    const lp = select('INTRADAY', cands, learner, { regimeOk: ok }); run('learner (learns day by day)', lp);
    for (const c of cands) { const lv = levels('INTRADAY', c.price, c.atr, c.daily); const R = simulate(dayMap.get(c.symbol), { ...lv }); if (R != null) pending.push({ x: c.x, R }); } // learner sees every candidate's outcome after the close
    const orb = cands.filter(c => c.x.orb > 0.5 && c.x.gapQuality > 0 && c.x.trend > 0).sort((a, b) => b.x.orb - a.x.orb).slice(0, maxPicks).map(c => ({ symbol: c.symbol, ...levels('INTRADAY', c.price, c.atr, c.daily) }));
    run('opening-range strength rule', ok ? orb : []);
    const liq = cands.filter(c => c.turnover >= 10e7), rp = []; while (rp.length < Math.min(maxPicks, liq.length)) { const c = liq[Math.floor(rnd() * liq.length)]; if (!rp.some(x => x.symbol === c.symbol)) rp.push({ symbol: c.symbol, ...levels('INTRADAY', c.price, c.atr, c.daily) }); }
    run('random liquid stocks', rp);
    log(`day ${d}`);
  }
  const out = { from: dates[0], to: dates.at(-1), days: dates.length, symbols: stocks.length, results: {} };
  const rand = S['random liquid stocks'];
  for (const [name, tr] of Object.entries(S)) {
    const Rs = tr.map(x => x.R), n = Rs.length, mean = n ? Rs.reduce((a, b) => a + b, 0) / n : 0, gw = Rs.filter(r => r > 0).reduce((a, b) => a + b, 0), gl = -Rs.filter(r => r < 0).reduce((a, b) => a + b, 0);
    const ser = dates.map(d => daily$[name]?.[d] ?? 0), se = neweyWestSE(ser, 5), m = ser.reduce((a, b) => a + b, 0) / (ser.length || 1);
    const half = Math.floor(dates.length / 2), h1 = tr.filter(x => x.d < dates[half]).map(x => x.R), h2 = tr.filter(x => x.d >= dates[half]).map(x => x.R), avg = a => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : null);
    out.results[name] = { trades: n, meanR: +mean.toFixed(3), win: n ? +(Rs.filter(r => r > 0).length / n).toFixed(3) : 0, pf: gl ? +(gw / gl).toFixed(2) : null, totalR: +Rs.reduce((a, b) => a + b, 0).toFixed(1), tStat: se > 0 ? +(m / se).toFixed(2) : 0, firstHalf: avg(h1), secondHalf: avg(h2) };
  }
  const v = out.results, best = Object.entries(v).filter(([k]) => !k.startsWith('random')).sort((a, b) => b[1].tStat - a[1].tStat)[0];
  out.verdict = best && best[1].tStat >= 2 && best[1].meanR > 0 && best[1].firstHalf > 0 && best[1].secondHalf > 0 && best[1].meanR > v['random liquid stocks'].meanR
    ? `"${best[0]}" shows an edge (t ${best[1].tStat}, positive in both halves). Still paper-trade first.`
    : 'No intraday strategy shows a reliable edge on this history (needs t ≥ 2, positive in both halves, and better than random picks). Treat intraday picks as unproven.';
  return out;
}
