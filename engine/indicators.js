// Pure indicator math. Bars are {t,o,h,l,c,v}. All functions are causal (no lookahead).
export const last = (a, k = 0) => a[a.length - 1 - k];
export const sma = (v, n) => { const o = []; let s = 0; for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= n) s -= v[i - n]; o.push(i >= n - 1 ? s / n : NaN); } return o; };
export function ema(v, n) { const k = 2 / (n + 1), o = []; let e; for (let i = 0; i < v.length; i++) { e = i === 0 ? v[0] : v[i] * k + e * (1 - k); o.push(e); } return o; }
export function rsi(c, n = 14) {
  const o = new Array(c.length).fill(NaN); if (c.length <= n) return o;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; d >= 0 ? g += d : l -= d; }
  g /= n; l /= n; o[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  return o;
}
export function trueRange(b) { return b.map((x, i) => i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c))); }
export function atr(b, n = 14) { const tr = trueRange(b), o = []; let a; for (let i = 0; i < tr.length; i++) { a = i < n ? (i === 0 ? tr[0] : (a * i + tr[i]) / (i + 1)) : (a * (n - 1) + tr[i]) / n; o.push(a); } return o; }
export function macd(c, f = 12, s = 26, g = 9) { const ef = ema(c, f), es = ema(c, s), m = ef.map((x, i) => x - es[i]), sg = ema(m, g); return { macd: m, signal: sg, hist: m.map((x, i) => x - sg[i]) }; }
export function adx(b, n = 14) {
  const o = new Array(b.length).fill(NaN); if (b.length < 2 * n + 1) return o;
  const tr = trueRange(b), pdm = [0], mdm = [0];
  for (let i = 1; i < b.length; i++) { const up = b[i].h - b[i - 1].h, dn = b[i - 1].l - b[i].l; pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0); }
  let st = 0, sp = 0, sm = 0; for (let i = 1; i <= n; i++) { st += tr[i]; sp += pdm[i]; sm += mdm[i]; }
  const dxs = []; for (let i = n; i < b.length; i++) {
    if (i > n) { st = st - st / n + tr[i]; sp = sp - sp / n + pdm[i]; sm = sm - sm / n + mdm[i]; }
    const pdi = 100 * sp / st, mdi = 100 * sm / st; dxs.push(100 * Math.abs(pdi - mdi) / ((pdi + mdi) || 1));
    if (dxs.length === n) o[i] = dxs.reduce((a, x) => a + x, 0) / n; else if (dxs.length > n) o[i] = (o[i - 1] * (n - 1) + dxs[dxs.length - 1]) / n;
  }
  return o;
}
export function bbands(c, n = 20, k = 2) { const m = sma(c, n); return c.map((_, i) => { if (i < n - 1) return { mid: NaN, up: NaN, lo: NaN, w: NaN }; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (c[j] - m[i]) ** 2; const sd = Math.sqrt(s / n); return { mid: m[i], up: m[i] + k * sd, lo: m[i] - k * sd, w: m[i] ? 2 * k * sd / m[i] : NaN }; }); }
export function vwap(b) { let pv = 0, v = 0; return b.map(x => { const tp = (x.h + x.l + x.c) / 3; pv += tp * x.v; v += x.v; return v ? pv / v : x.c; }); }
export const roc = (c, n) => c.length > n ? c[c.length - 1] / c[c.length - 1 - n] - 1 : NaN;
export const highest = (a, n) => Math.max(...a.slice(-n));
export const lowest = (a, n) => Math.min(...a.slice(-n));
export const tanh = Math.tanh;
export const clamp = (x, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, x));
