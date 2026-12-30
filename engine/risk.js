// Trade levels. Long-only. Prices aligned to NSE tick (0.05).
import { lowest } from './indicators.js';
export const tick = (p, mode = 'round', step = 0.05) => { const u = Math.round(step * 100), t = 100 * p / u; const v = mode === 'floor' ? Math.floor(t + 1e-9) : mode === 'ceil' ? Math.ceil(t - 1e-9) : Math.round(t); return +(v * u / 100).toFixed(2); };
export function levels(kind, price, atr, daily, override) {
  const mult = override ? { s: override[0], t: override[1] } : kind === 'INTRADAY' ? { s: 0.4, t: 0.85 } : { s: 1.0, t: 2.0 }; // swing default: research config B; the active strategy passes its own
  let stopD = mult.s * atr;
  if (kind === 'SWING') { const sw = lowest(daily.slice(-6).map(b => b.l), 6); const d2 = price - sw * 0.998; if (d2 > stopD * 0.7 && d2 < 2.4 * atr) stopD = d2; } // tuck stop under recent swing low when sensible
  const buy = tick(price), stop = tick(buy - stopD, 'floor'), risk = buy - stop;
  if (mult.t == null) return { buy, stop, target: null, rr: Infinity, riskPct: risk / buy }; // time exit only (no fixed target)
  const target = tick(buy + Math.max(mult.t * atr, 1.8 * risk), 'floor');
  return { buy, stop, target, rr: (target - buy) / risk, riskPct: risk / buy };
}

// Round-trip friction as a fraction of price (brokerage + STT + exchange/GST + slippage). Applied to every learned outcome so the model can't "discover" edges that costs erase.
// All day trades end at 3:00 pm. Since 3 Aug 2026 shares with futures and options stop normal trading at 3:15 pm (closing auction until 3:35), and brokers close intraday positions in them from about 2:56 to 3:12 pm.
export const DAY_END = 900;
export const COST = { SWING: 0.0025, INTRADAY: 0.0008, FNO: 0.01, DIP: 0.0015 }; // FNO: flat brokerage + STT/exchange on premium, ~1% of a small premium position
export const netR = (kind, buy, risk, gross) => gross - (buy * COST[kind]) / risk;
