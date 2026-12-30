// F&O (stock options, buy-side only): contract selection from the mStock scrip master + premium levels derived from the underlying's levels.
import { normCdf } from './stats.js';
import { tick } from './risk.js';
const R = 0.065; // risk-free rate (approx. Indian T-bill)
const YEAR = 365 * 864e5;
export const MIN_RR = 1.5;
export function bs(type, S, K, T, v) {
  if (T <= 0 || v <= 0) return Math.max(0, type === 'CE' ? S - K : K - S);
  const d1 = (Math.log(S / K) + (R + v * v / 2) * T) / (v * Math.sqrt(T)), d2 = d1 - v * Math.sqrt(T);
  return type === 'CE' ? S * normCdf(d1) - K * Math.exp(-R * T) * normCdf(d2) : K * Math.exp(-R * T) * normCdf(-d2) - S * normCdf(-d1);
}
export function delta(type, S, K, T, v) { if (T <= 0) return type === 'CE' ? +(S > K) : -(S < K); const d1 = (Math.log(S / K) + (R + v * v / 2) * T) / (v * Math.sqrt(T)); return type === 'CE' ? normCdf(d1) : normCdf(d1) - 1; }
// Implied volatility by bisection; null when the premium is outside the no-arbitrage range.
export function impliedVol(type, price, S, K, T) {
  if (!(price > 0) || T <= 0) return null; let lo = 0.01, hi = 3;
  if (price < bs(type, S, K, T, lo) - 1e-6 || price > bs(type, S, K, T, hi)) return null;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; bs(type, S, K, T, m) > price ? (hi = m) : (lo = m); } return (lo + hi) / 2;
}
// Expiry strings seen in scrip masters: "2026-12-30", "30-Dec-2026", "30DEC2026". Options expire 15:30 IST.
export function parseExpiry(s) {
  s = String(s || '').trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return Date.UTC(+m[1], +m[2] - 1, +m[3], 10, 0);
  const MON = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC';
  if ((m = s.toUpperCase().match(/^(\d{1,2})[- ]?([A-Z]{3})[- ]?(\d{2,4})$/))) { const mo = MON.indexOf(m[2]) / 3; if (mo < 0) return NaN; const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return Date.UTC(y, mo, +m[1], 10, 0); }
  return NaN;
}
// Price step of a contract. Options on lower-priced shares trade in 1 paisa steps, the rest in 5; some lists give it in paise.
export function tickStep(x) { const v = +x, r = v >= 1 ? v / 100 : v; return r >= 0.01 && r <= 0.05 ? +r.toFixed(2) : 0.05; }
// Parse the scrip master CSV -> Map underlying -> [{ts, type, strike, expiry, lot}] for NFO stock & index options.
export function parseScriptMaster(csv) {
  const lines = csv.split(/\r?\n/), head = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/"/g, '')), ix = k => head.indexOf(k), out = new Map();
  const [cTs, cName, cExp, cK, cLot, cType, cEx, cSeg] = ['tradingsymbol', 'name', 'expiry', 'strike', 'lot_size', 'instrument_type', 'exchange', 'segment'].map(ix), cTick = ix('tick_size'), cTok = ['instrument_token', 'token', 'exchange_token'].map(ix).find(i => i >= 0);
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue; const c = lines[i].split(',').map(x => x.trim().replace(/^"|"$/g, ''));
    if ((c[cEx] || '').toUpperCase() !== 'NFO' && !/^NFO/i.test(c[cSeg] || '')) continue;
    const ts = c[cTs]; let type = (c[cType] || '').toUpperCase(); if (type !== 'CE' && type !== 'PE') type = /CE$/.test(ts) ? 'CE' : /PE$/.test(ts) ? 'PE' : ''; if (!type) continue;
    const strike = parseFloat(c[cK]), lot = parseInt(c[cLot], 10), expiry = parseExpiry(c[cExp]), name = (c[cName] || '').toUpperCase();
    if (!(strike > 0) || !(lot > 0) || !Number.isFinite(expiry) || !name) continue;
    if (!out.has(name)) out.set(name, []); out.get(name).push({ ts, type, strike, expiry, lot, step: tickStep(c[cTick]), token: cTok != null ? c[cTok] : undefined });
  }
  return out;
}
// Nearest expiry with >= minDays left; strike nearest the spot (ATM).
export function chooseContract(chain, type, spot, now, minDays = 3) {
  const live = (chain || []).filter(o => o.type === type && o.expiry - now >= minDays * 864e5); if (!live.length) return null;
  const exp = Math.min(...live.map(o => o.expiry)), same = live.filter(o => o.expiry === exp);
  return same.reduce((b, o) => (Math.abs(o.strike - spot) < Math.abs(b.strike - spot) ? o : b));
}
// Premium buy/target/stop from the underlying's intraday levels. side: CE uses (uTarget > spot > uStop), PE mirrored.
export function optionLevels({ type, spot, strike, expiry, premium, uTarget, uStop, now, maxLossPct = 0.35, step = 0.05 }) {
  const T = (expiry - now) / YEAR, v = impliedVol(type, premium, spot, strike, T) ?? 0.3, Tx = Math.max(1e-6, T - 0.25 / 365); // ~6h of decay by exit
  const buy = tick(premium, 'round', step), tgt = tick(bs(type, uTarget, strike, Tx, v), 'floor', step);
  let stop = tick(bs(type, uStop, strike, Tx, v), 'floor', step); stop = Math.max(stop, tick(buy * (1 - maxLossPct), 'ceil', step));
  return { buy, target: tgt, stop, iv: v, delta: delta(type, spot, strike, T, v), maxBuy: tick((tgt + MIN_RR * stop) / (1 + MIN_RR), 'floor', step), rr: (tgt - buy) / Math.max(step, buy - stop) }; // maxBuy: above this price the reward is under MIN_RR times the risk
}
// Bearish view for puts: flip the directional factors; non-directional ones (valuation, quality, delivery, squeeze, volume) stay as they are.
const DIRECTIONAL = ['trend', 'momentum', 'macdHist', 'adxTrend', 'breakout', 'relStrength', 'news', 'flows', 'vwapPos', 'orb', 'gapQuality'];
export function mirror(x) { const y = { ...x }; for (const k of DIRECTIONAL) y[k] = -(x[k] ?? 0); y.rsiZone = 0; return y; }
export const optName = (o, und) => `${und} ${o.strike % 1 ? o.strike : o.strike.toFixed(0)} ${o.type}`;

// ---------- Entry rules for option picks (30 Dec 2026). A pick now waits for the share to break the morning's range, and is priced at that moment.
// These are safety rules, not a tested edge: option picks stay on paper until their own record says otherwise.
export const ENTRY = { stopAtr: 0.6, targetAtr: 1.2, buffer: 0.05, chase: 0.35, until: 840, maxSpread: 0.06, stuckMs: 180e3 }; // ATR multiples; `until` = 2:00 pm in minutes
export function entryPlan(type, q, atr) { const b = ENTRY.buffer * atr; return type === 'PE' ? { trigger: +(q.l - b).toFixed(2), cancel: +q.h.toFixed(2) } : { trigger: +(q.h + b).toFixed(2), cancel: +q.l.toFixed(2) }; }
// 'WAIT' | 'GO' | 'CANCEL' (went the other way) | 'MISSED' (already well past the trigger when first seen)
export function entryState(type, spot, { trigger, cancel }, atr) {
  const past = type === 'PE' ? trigger - spot : spot - trigger, wrong = type === 'PE' ? spot > cancel : spot < cancel;
  return wrong ? 'CANCEL' : past < 0 ? 'WAIT' : past > ENTRY.chase * atr ? 'MISSED' : 'GO';
}
// Yearly volatility of the share from its last 20 daily closes.
export function realizedVol(daily, n = 20) { const c = daily.slice(-n - 1).map(b => b.c), r = c.slice(1).map((x, i) => Math.log(x / c[i])); if (r.length < 10) return null; const m = r.reduce((a, x) => a + x, 0) / r.length; return Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / (r.length - 1) * 252); }
// Does the option's price fit the share's price right now? A left-over price from an earlier trade does not.
export function plausible({ type, premium, spot, strike, expiry, now, daily }) { const v = impliedVol(type, premium, spot, strike, (expiry - now) / YEAR), h = realizedVol(daily); return v != null && v >= Math.max(0.08, (h ?? 0) * 0.35) && v <= Math.max(1, (h ?? 0) * 3); }
