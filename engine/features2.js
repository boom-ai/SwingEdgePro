// Causal per-stock features + market series for the strict validator. Pure; O(n) per stock; the value at index i uses bars 0..i only.
// Bars: {o,h,l,c,v,d?} (d = delivery %, null/undefined allowed). Missing/insufficient history -> NaN.
export const LIQ = { minPrice: 20, minTurnover: 5e7, atrPct: [0.012, 0.07] };
const F32 = n => new Float32Array(n).fill(NaN);
function rollMax(a, w) { const n = a.length, o = F32(n), dq = new Int32Array(n); let hd = 0, tl = 0; for (let i = 0; i < n; i++) { while (tl > hd && a[dq[tl - 1]] <= a[i]) tl--; dq[tl++] = i; if (dq[hd] <= i - w) hd++; if (i >= w - 1) o[i] = a[dq[hd]]; } return o; }
export function seriesFeatures(bars) {
  const n = bars.length, c = new Float64Array(n), h = new Float64Array(n), v = new Float64Array(n), d = new Float64Array(n), tr = new Float64Array(n);
  for (let i = 0; i < n; i++) { const b = bars[i]; c[i] = b.c; h[i] = b.h; v[i] = b.v; d[i] = b.d == null || !Number.isFinite(b.d) ? NaN : b.d; tr[i] = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)); }
  const f = { atr14: new Float64Array(n).fill(NaN), atrRatio: F32(n), ema20: F32(n), ema50: F32(n), ema200: F32(n), sma50: F32(n), sma200: F32(n), nh: F32(n), mom61: F32(n), mom31: F32(n), r5: F32(n), r20: F32(n), vol60: F32(n), hi20prev: F32(n), volRatio: F32(n), dz: F32(n), turnover20: new Float64Array(n).fill(NaN), dayRet: F32(n), gapUp: F32(n), clv: F32(n), mom121: F32(n), smooth: F32(n), liq: new Uint8Array(n) };
  // Wilder ATR14 (seeded with the mean of the first 14 true ranges) and SMA-of-TR 5/20 for the squeeze ratio.
  let a = 0, s5 = 0, s20 = 0; for (let i = 0; i < n; i++) {
    if (i < 14) { a += tr[i]; if (i === 13) { a /= 14; f.atr14[i] = a; } } else { a = (a * 13 + tr[i]) / 14; f.atr14[i] = a; }
    s5 += tr[i]; if (i >= 5) s5 -= tr[i - 5]; s20 += tr[i]; if (i >= 20) s20 -= tr[i - 20]; if (i >= 19 && s20 > 0) f.atrRatio[i] = (s5 / 5) / (s20 / 20);
  }
  for (const [k, p] of [['ema20', 20], ['ema50', 50], ['ema200', 200]]) { const kk = 2 / (p + 1); let e = c[0]; for (let i = 0; i < n; i++) { e = i === 0 ? c[0] : c[i] * kk + e * (1 - kk); if (i >= p - 1) f[k][i] = e; } }
  for (const [k, p] of [['sma50', 50], ['sma200', 200]]) { let s = 0; for (let i = 0; i < n; i++) { s += c[i]; if (i >= p) s -= c[i - p]; if (i >= p - 1) f[k][i] = s / p; } }
  const hm = rollMax(h, 252); for (let i = 251; i < n; i++) f.nh[i] = c[i] / hm[i];
  const h20 = rollMax(h, 20); for (let i = 20; i < n; i++) f.hi20prev[i] = h20[i - 1];
  for (let i = 126; i < n; i++) f.mom61[i] = c[i - 21] / c[i - 126] - 1; for (let i = 63; i < n; i++) f.mom31[i] = c[i - 21] / c[i - 63] - 1;
  for (let i = 5; i < n; i++) f.r5[i] = c[i] / c[i - 5] - 1; for (let i = 20; i < n; i++) f.r20[i] = c[i] / c[i - 20] - 1;
  { let s = 0, q = 0; for (let i = 1; i < n; i++) { const r = c[i] / c[i - 1] - 1; s += r; q += r * r; if (i > 60) { const o = c[i - 60] / c[i - 61] - 1; s -= o; q -= o * o; } if (i >= 60) f.vol60[i] = Math.sqrt(Math.max(0, (q - s * s / 60) / 59)); } }
  { let s = 0; for (let i = 0; i < n; i++) { if (i >= 20) { const av = s / 20; if (av > 0) f.volRatio[i] = v[i] / av; } s += v[i]; if (i >= 20) s -= v[i - 20]; } }
  { let s = 0; for (let i = 0; i < n; i++) { s += c[i] * v[i]; if (i >= 20) s -= c[i - 20] * v[i - 20]; if (i >= 19) f.turnover20[i] = s / 20; } }
  { let n5 = 0, s5d = 0, n60 = 0, s60 = 0, q60 = 0; for (let i = 0; i < n; i++) {
    if (d[i] === d[i]) { n5++; s5d += d[i]; n60++; s60 += d[i]; q60 += d[i] * d[i]; }
    if (i >= 5 && d[i - 5] === d[i - 5]) { n5--; s5d -= d[i - 5]; }
    if (i >= 60 && d[i - 60] === d[i - 60]) { n60--; s60 -= d[i - 60]; q60 -= d[i - 60] * d[i - 60]; }
    if (i >= 59 && n5 === 5 && n60 >= 45) { const m60 = s60 / n60, sd = Math.sqrt(Math.max(0, (q60 - n60 * m60 * m60) / (n60 - 1))); if (sd > 1e-9) f.dz[i] = (s5d / 5 - m60) / sd; } } }
  // Event-day shape (gap, day return, close location) and 12-1 momentum quality (share of up days minus down days, "frog in the pan").
  for (let i = 0; i < n; i++) { f.clv[i] = h[i] > bars[i].l ? (c[i] - bars[i].l) / (h[i] - bars[i].l) : 0.5; if (i) { f.dayRet[i] = c[i] / c[i - 1] - 1; f.gapUp[i] = bars[i].o / c[i - 1] - 1; } if (i >= 252) f.mom121[i] = c[i - 21] / c[i - 252] - 1; }
  { let s = 0; for (let i = 1; i < n; i++) { s += Math.sign(c[i] - c[i - 1]); if (i > 126) s -= Math.sign(c[i - 126] - c[i - 127]); if (i >= 126) f.smooth[i] = s / 126; } }
  for (let i = 0; i < n; i++) { const ap = f.atr14[i] / c[i]; f.liq[i] = c[i] >= LIQ.minPrice && f.turnover20[i] >= LIQ.minTurnover && ap >= LIQ.atrPct[0] && ap <= LIQ.atrPct[1] ? 1 : 0; }
  return f;
}
// stocks: [{bars, f, di}] where di[pos] = index of the bar's date on the shared grid of N dates.
// Equal-weight daily return of liquid stocks (membership = liquid at the PREVIOUS bar), EW index, its 200d SMA, breadth50, ew24m, ew21d, ew20.
export function marketSeries(stocks, N) {
  const sum = new Float64Array(N), cnt = new Int32Array(N), above = new Int32Array(N), bcnt = new Int32Array(N);
  for (const s of stocks) { const { bars, f, di } = s;
    for (let i = 0; i < bars.length; i++) {
      const d = di[i]; if (f.liq[i] && f.sma50[i] === f.sma50[i]) { bcnt[d]++; if (bars[i].c > f.sma50[i]) above[d]++; }
      if (i > 0 && di[i - 1] === d - 1 && f.liq[i - 1]) { sum[d] += bars[i].c / bars[i - 1].c - 1; cnt[d]++; } } }
  const ret = new Float64Array(N), idx = new Float64Array(N), sma200 = new Float64Array(N).fill(NaN), breadth50 = new Float64Array(N).fill(NaN);
  const ew24m = new Float64Array(N).fill(NaN), ew21d = new Float64Array(N).fill(NaN), ew20 = new Float64Array(N).fill(NaN), nLiquid = bcnt;
  let s200 = 0; for (let d = 0; d < N; d++) {
    ret[d] = cnt[d] ? sum[d] / cnt[d] : 0; idx[d] = d === 0 ? 1 : idx[d - 1] * (1 + ret[d]);
    s200 += idx[d]; if (d >= 200) s200 -= idx[d - 200]; if (d >= 199) sma200[d] = s200 / 200;
    if (bcnt[d]) breadth50[d] = above[d] / bcnt[d];
    if (d >= 504) ew24m[d] = idx[d] / idx[d - 504] - 1; if (d >= 21) ew21d[d] = idx[d] / idx[d - 21] - 1; if (d >= 20) ew20[d] = idx[d] / idx[d - 20] - 1;
  }
  return { ret, idx, sma200, breadth50, ew24m, ew21d, ew20, nLiquid };
}
// Percentile rank in [0,1] of each value among the array (ties get the lower rank; NaNs -> NaN).
export function percentRanks(vals) {
  const n = vals.length, ord = []; for (let i = 0; i < n; i++) if (vals[i] === vals[i]) ord.push(i); ord.sort((a, b) => vals[a] - vals[b]);
  const out = new Float64Array(n).fill(NaN), m = ord.length; for (let j = 0; j < m; j++) { let k = j; while (k > 0 && vals[ord[k - 1]] === vals[ord[j]]) k--; out[ord[j]] = m > 1 ? k / (m - 1) : 0.5; } return out;
}
// Industry 6-1 momentum: mean mom61 per sector (sectors with >= minMembers liquid members), returns the top-k sector names as a Set.
export function topIndustries(sectors, mom61, k = 3, minMembers = 5) {
  const agg = new Map(); for (let i = 0; i < sectors.length; i++) { const sc = sectors[i]; if (!sc || sc === 'NA' || !(mom61[i] === mom61[i])) continue; const e = agg.get(sc) ?? [0, 0]; e[0] += mom61[i]; e[1]++; agg.set(sc, e); }
  return new Set([...agg].filter(([, e]) => e[1] >= minMembers).map(([s, e]) => [s, e[0] / e[1]]).sort((a, b) => b[1] - a[1]).slice(0, k).map(x => x[0]));
}
