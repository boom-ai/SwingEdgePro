// Offline walk-forward replay of price history -> pretrains the SWING brain. Strictly chronological (prequential), no lookahead:
// features use bars up to day i; the outcome uses bars after i, with stop-first assumption when both levels trade in one bar.
import { computeFactors } from './factors.js'; import { levels, netR } from './risk.js'; import { rng } from './sim.js'; import { suspectGaps } from './candidates.js';
export function swingOutcome(bars, i, lv, horizon = 6, costed = true) {
  const risk = lv.buy - lv.stop; if (!(risk > 0) || i + horizon >= bars.length) return null;
  const out = g => costed ? netR('SWING', lv.buy, risk, g) : g;
  for (let j = i + 1; j <= i + horizon; j++) {
    const b = bars[j];
    if (b.o <= lv.stop) return out((b.o - lv.buy) / risk); // gapped through the stop
    if (b.l <= lv.stop) return out(-1);                    // stop wins any same-bar tie (conservative)
    if (b.h >= lv.target) return out((lv.target - lv.buy) / risk);
  }
  return out((bars[i + horizon].c - lv.buy) / risk);       // time exit
}
export function collectSwingSamples(stocks, { step = 7, warmup = 210, horizon = 6, maxSamples = 30000, seed = 1 } = {}) {
  const r = rng(seed), all = [];
  for (const s of stocks) {
    const bars = s.daily, gaps = suspectGaps(bars); for (let i = warmup + Math.floor(r() * step); i + horizon < bars.length; i += step) if (!gaps.some(g => g > i - 259 && g <= i + horizon)) all.push([s, i]);
  }
  while (all.length > maxSamples) all.splice(Math.floor(r() * all.length), 1);
  const out = [];
  for (const [s, i] of all) {
    const win = s.daily.slice(Math.max(0, i - 259), i + 1), f = computeFactors({ daily: win }); if (!Number.isFinite(f.atr)) continue;
    const lv = levels('SWING', f.price, f.atr, win); if (lv.rr < 1.8 || !(lv.target > lv.buy)) continue;
    const R = swingOutcome(s.daily, i, lv, horizon); if (R == null) continue;
    out.push({ t: s.daily[i].t, x: f.x, R });
  }
  return out.sort((a, b) => a.t - b.t);
}
export function bootstrapSwing(brain, stocks, opts) {
  const samples = collectSwingSamples(stocks, opts); let promos = 0;
  samples.forEach((s, k) => { brain.observe(s.x, s.R); if (k % 250 === 249 && brain.tryPromote(s.t).promoted) promos++; });
  return { samples: samples.length, promos, meanR: samples.length ? samples.reduce((a, s) => a + s.R, 0) / samples.length : 0 };
}
