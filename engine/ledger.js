// Server-side pick tracking from daily OHLC (no live feed needed). Limit-buy at `buy` on the first session; stop wins same-bar ties.
import { netR } from './risk.js';
export function resolveEntry(bars, e, horizon = 6, { filled = false } = {}) {
  const j0 = bars.findIndex(b => b.t > Date.parse(e.day + 'T00:00:00Z')); if (j0 < 0) return { status: 'OPEN' };
  const risk = e.buy - e.stop, b0 = bars[j0], target = e.target ?? Infinity; // null target = time exit only
  if (!filled && b0.l > e.buy) return { status: 'NOFILL' };                       // limit not reached on day 1 -> cancelled, no learning
  const gross = (px) => (px - e.buy) / risk;
  for (let j = j0; j < j0 + horizon; j++) {
    const b = bars[j]; if (!b) return { status: 'OPEN' };
    if (j > j0 && b.o <= e.stop) return done('LOST', gross(b.o), b.t);
    if (b.l <= e.stop) return done('LOST', -1, b.t);
    if (b.h >= target) return done('WON', gross(target), b.t);
  }
  return done('EXPIRED', gross(bars[j0 + horizon - 1].c), bars[j0 + horizon - 1].t);
  function done(status, g, t) { return { status, R: netR('SWING', e.buy, risk, g), exit: +(e.buy + g * risk).toFixed(2), exitedAt: t }; }
}
