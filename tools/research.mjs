// Walk-forward research on real NSE daily history (swing only; there is no free intraday/option history).
// Features use bars up to day d; outcomes use bars after d; learner labels are released only after the holding period (no lookahead).
// In-sample = first 70% of sample dates, out-of-sample (OOS) = last 30%.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { computeFactors, FACTOR_NAMES } from '../engine/factors.js'; import { lowest } from '../engine/indicators.js';
import { Brain, PRIORS } from '../engine/learner.js'; import { suspectGaps } from '../engine/candidates.js'; import { storeToStocks } from './lib.mjs';
const COST = 0.0025, STEP = +process.env.STEP || 3, t0 = Date.now();
const stocks = existsSync('data/history.json.gz') ? storeToStocks(JSON.parse(gunzipSync(readFileSync('data/history.json.gz')))) : JSON.parse(readFileSync(process.env.SNAP || 'data/snapshot.json')).stocks;
// Level configs: stop = s*ATR (tucked under the 6-day swing low when sensible), target = max(t*ATR, 1.8*risk), max holding H sessions.
const CFGS = { 'A 1.4/3.0 6d (current)': [1.4, 3.0, 6], 'B 1.0/2.0 6d': [1.0, 2.0, 6], 'C 1.4/3.0 10d': [1.4, 3.0, 10], 'D 2.0/4.0 10d': [2.0, 4.0, 10], 'E 1.0/3.0 10d': [1.0, 3.0, 10], 'F 1.5/2.5 4d': [1.5, 2.5, 4] };
const tick = (p, m) => { const t = p * 20; return (m === 'f' ? Math.floor(t + 1e-9) : Math.round(t)) / 20; };
function outcome(bars, i, price, atr, [s, t, H]) {
  let stopD = s * atr; const sw = lowest(bars.slice(Math.max(0, i - 5), i + 1).map(b => b.l), 6), d2 = price - sw * 0.998; if (d2 > stopD * 0.7 && d2 < 2.4 * atr) stopD = d2;
  const buy = tick(price), stop = tick(buy - stopD, 'f'), risk = buy - stop; if (!(risk > 0) || i + H >= bars.length) return null;
  const target = tick(buy + Math.max(t * atr, 1.8 * risk), 'f'), net = g => g - (buy * COST) / risk;
  for (let j = i + 1; j <= i + H; j++) { const b = bars[j]; if (b.o <= stop) return net((b.o - buy) / risk); if (b.l <= stop) return net(-1); if (b.h >= target) return net((target - buy) / risk); }
  return net((bars[i + H].c - buy) / risk);
}
// Date grid shared by all stocks.
const allDates = [...new Set(stocks.flatMap(s => s.daily.map(b => b.t)))].sort((a, b) => a - b), idx = new Map(allDates.map((t, i) => [t, i]));
const sampleDates = allDates.filter((_, i) => i >= 210 && i + 11 < allDates.length && i % STEP === 0);
const pos = stocks.map(s => new Map(s.daily.map((b, i) => [b.t, i])));
const byDate = new Map();
for (let k = 0; k < stocks.length; k++) {
  const s = stocks[k], bars = s.daily, gaps = suspectGaps(bars);
  for (const t of sampleDates) {
    const i = pos[k].get(t); if (i == null || i < 210 || i + 11 >= bars.length) continue;
    const c = bars[i].c; if (c < 20) continue; let turn = 0; for (let j = i - 19; j <= i; j++) turn += bars[j].c * bars[j].v; if (turn / 20 < 5e7) continue;
    if (gaps.some(g => g > i - 259 && g <= i + 10)) continue;
    const f = computeFactors({ daily: bars.slice(i - 259 < 0 ? 0 : i - 259, i + 1) }); if (!Number.isFinite(f.atr) || f.atrPct < 0.012 || f.atrPct > 0.07) continue;
    const R = {}; for (const [n, cfg] of Object.entries(CFGS)) R[n] = outcome(bars, i, c, f.atr, cfg);
    if (!byDate.has(t)) byDate.set(t, []); byDate.get(t).push({ sym: s.symbol, sector: s.sector, x: f.x, R });
  }
}
const dates = [...byDate.keys()].sort((a, b) => a - b), cut = dates[Math.floor(dates.length * 0.7)];
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const stats = rs => ({ n: rs.length, meanR: +mean(rs).toFixed(3), win: +(rs.filter(r => r > 0).length / (rs.length || 1)).toFixed(3), totalR: +rs.reduce((a, b) => a + b, 0).toFixed(1) });
const split = (rows) => ({ IS: stats(rows.filter(r => r.t < cut).map(r => r.R)), OOS: stats(rows.filter(r => r.t >= cut).map(r => r.R)) });
const breadth = t => { const a = byDate.get(t); return a.filter(s => s.x.trend > 0).length / a.length; };
const TOP = 5;
// Strategies: each returns the picks for a date (array of samples), given the per-date candidate list.
const rule = (score, filter = () => true) => (list) => list.filter(filter).sort((a, b) => score(b) - score(a)).slice(0, TOP);
const STRATS = {
  'all candidates (baseline)': (list) => list,
  'momentum leaders': rule(s => s.x.relStrength + s.x.momentum, s => s.x.trend >= 0.5 && s.x.momentum > 0),
  'breakout + volume': rule(s => s.x.breakout + s.x.volSurge, s => s.x.trend >= 0.5 && s.x.breakout > 0.2 && s.x.volSurge > 0.2),
  'trend pullback': rule(s => s.x.relStrength - s.x.rsiZone * 0, s => s.x.trend >= 0.75 && s.x.momentum > 0 && s.x.macdHist < 0),
};
const report = { generatedAt: new Date().toISOString(), symbols: stocks.length, sampleDates: dates.length, samples: [...byDate.values()].reduce((a, b) => a + b.length, 0),
  oosFrom: new Date(cut).toISOString().slice(0, 10), from: new Date(dates[0]).toISOString().slice(0, 10), to: new Date(dates.at(-1)).toISOString().slice(0, 10), results: {} };
for (const cfg of Object.keys(CFGS)) {
  const res = {};
  for (const [name, pick] of Object.entries(STRATS)) for (const reg of [false, true]) {
    const rows = []; for (const t of dates) { if (reg && breadth(t) < 0.5) continue; for (const s of pick(byDate.get(t))) if (s.R[cfg] != null) rows.push({ t, R: s.R[cfg] }); }
    res[name + (reg ? ' + regime' : '')] = split(rows);
  }
  // Current learner, trained walk-forward: labels released only after H sessions.
  for (const reg of [false, true]) {
    const H = CFGS[cfg][2], brain = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING }), queue = [], rows = [];
    for (const t of dates) {
      const di = idx.get(t); while (queue.length && idx.get(queue[0].t) + H < di) { const q = queue.shift(); for (const s of q.list) if (s.R[cfg] != null) brain.observe(s.x, s.R[cfg]); brain.tryPromote(q.t); brain.maybeRollback(q.t); }
      const list = byDate.get(t); queue.push({ t, list });
      if (reg && breadth(t) < 0.5) continue;
      const sel = list.map(s => ({ s, e: brain.edge(s.x) })).filter(o => o.e >= 0.03).sort((a, b) => b.e - a.e).slice(0, TOP);
      for (const o of sel) if (o.s.R[cfg] != null) rows.push({ t, R: o.s.R[cfg] });
    }
    res['learner (app today)' + (reg ? ' + regime' : '')] = split(rows);
  }
  report.results[cfg] = res;
}
// Factor quintiles (in-sample only): which inputs actually separate winners, under the current config.
const base = Object.keys(CFGS)[0], isRows = dates.filter(t => t < cut).flatMap(t => byDate.get(t)).filter(s => s.R[base] != null);
report.factorQuintiles = {};
for (const k of FACTOR_NAMES) { const v = isRows.map(s => [s.x[k] ?? 0, s.R[base]]).sort((a, b) => a[0] - b[0]); const q = 5, out = [];
  for (let j = 0; j < q; j++) { const part = v.slice(Math.floor(j * v.length / q), Math.floor((j + 1) * v.length / q)); out.push(+mean(part.map(p => p[1])).toFixed(3)); } report.factorQuintiles[k] = out; }
report.seconds = Math.round((Date.now() - t0) / 1000);
mkdirSync('state', { recursive: true }); writeFileSync('state/research.json', JSON.stringify(report, null, 1));
console.log(`research: ${report.samples} samples over ${report.sampleDates} dates in ${report.seconds}s; OOS from ${report.oosFrom}`);
