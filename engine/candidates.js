// Shared by the app and the server tracker: universe -> scored-ready candidates. Intraday needs REAL intraday bars; never fabricated in live mode.
import { computeFactors } from './factors.js'; import { openingBars } from './sim.js'; import { ema, roc, last, tanh, clamp } from './indicators.js';
export function suspectGaps(bars, lim = 0.25) { const g = []; for (let i = 1; i < bars.length; i++) if (Math.abs(bars[i].c / bars[i - 1].c - 1) > lim) g.push(i); return g; } // splits/bonuses in unadjusted data look like crashes
export function marketBreadth(stocks) {
  let above = 0, n = 0; const rets = [];
  for (const s of stocks) { const c = s.daily.map(b => b.c); if (c.length < 60) continue; n++; if (last(c) > last(ema(c, 50))) above++; const r = roc(c, 20); if (Number.isFinite(r)) rets.push(r); }
  rets.sort((a, b) => a - b); return { breadth: n ? above / n : 1, ret20: rets.length ? rets[Math.floor(rets.length / 2)] : 0, n };
}
// Intraday factors from a day-OHLC quote taken at ~09:30, when day high/low ~= the 15-min opening range.
// vwapPos uses the OHLC mean as a PROXY for VWAP (the quote carries no volume); the learner trains on these exact features, so consistency matters more than the name.
export function applyQuote(x, q, prevClose) {
  const px = q.c, range = q.h - q.l, pos = range > 0 ? (px - q.l) / range : 0.5, ohlc4 = (q.o + q.h + q.l + px) / 4;
  x.vwapPos = tanh((px - ohlc4) / ohlc4 / 0.004); x.orb = clamp((pos - 0.5) * 1.2 + (px >= q.h * 0.9985 ? 0.3 : 0)); x.gapQuality = tanh((q.o - prevClose) / prevClose / 0.015) * (px >= q.o ? 1 : -0.5);
}
export function buildCandidates(uni, kind, { mkt = { ret20: 0 }, synth = null, quotes = null } = {}) {
  return uni.map(s => {
    const win = s.daily.slice(-260); if (suspectGaps(win).length) return null;
    let intraday = null, quote = null, prev = win[win.length - 1].c;
    if (kind === 'INTRADAY') { quote = quotes?.get?.(s.symbol) ?? null; if (quote) { if (Math.abs(quote.c / prev - 1) > 0.2) return null; } else { intraday = s.intraday ?? (synth ? openingBars(s, synth) : null); if (!intraday) return null; } }
    const f = computeFactors({ daily: win, fund: s.fund, flows: s.flows, news: s.news, delivPct: s.delivPct, mkt, intraday }); if (!Number.isFinite(f.atr)) return null;
    if (quote) applyQuote(f.x, quote, prev);
    const price = quote ? quote.c : intraday ? intraday[intraday.length - 1].c : f.price;
    const gap = quote ? quote.o / prev - 1 : intraday ? intraday[0].o / prev - 1 : 0;
    return { gap, symbol: s.symbol, name: s.name, sector: s.sector ?? 'NA', daily: win, x: f.x, atr: f.atr, atrPct: f.atr / price, price, coverage: f.coverage, turnover: s.turnover ?? win.slice(-20).reduce((a, b) => a + b.v * b.c, 0) / 20, restricted: s.restricted };
  }).filter(Boolean);
}
