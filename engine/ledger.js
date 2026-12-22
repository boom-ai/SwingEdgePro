// Server-side pick tracking from daily OHLC (no live feed needed). Limit-buy at `buy` on the first session; stop wins same-bar ties.
import { netR } from './risk.js';
export function resolveEntry(bars, e, horizon = 6, { filled = false } = {}) {
  const j0 = bars.findIndex(b => b.t > Date.parse(e.day + 'T00:00:00Z')); if (j0 < 0) return { status: 'OPEN' };
  let stop = e.stop0 ?? e.stop, hiC = e.buy; const risk = e.buy - stop, b0 = bars[j0], target = e.target ?? Infinity; // null target = time exit only
  if (!filled && b0.l > e.buy) return { status: 'NOFILL' };                       // limit not reached on day 1 -> cancelled, no learning
  const gross = (px) => (px - e.buy) / risk;
  for (let j = j0; j < j0 + horizon; j++) {
    const b = bars[j]; if (!b) return { status: 'OPEN' };
    if (j > j0 && b.o <= stop) return done(b.o > e.buy ? 'TRAIL' : 'LOST', gross(b.o), b.t);
    if (b.l <= stop) return done(stop > e.buy ? 'TRAIL' : 'LOST', gross(stop), b.t);
    if (b.h >= target) return done('WON', gross(target), b.t);
    if (e.trail && e.atr && b.c > hiC) { hiC = b.c; stop = Math.max(stop, hiC - e.trail * e.atr); } // trailing stop: rises with the highest close, active from the next bar
  }
  return done('EXPIRED', gross(bars[j0 + horizon - 1].c), bars[j0 + horizon - 1].t);
  function done(status, g, t) { return { status, R: netR('SWING', e.buy, risk, g), exit: +(e.buy + g * risk).toFixed(2), exitedAt: t }; }
}
