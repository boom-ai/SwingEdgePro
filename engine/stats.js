// Statistics used by the promotion gate (Probabilistic / Deflated Sharpe, Bailey & Lopez de Prado).
export const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
export const std = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); };
export function moments(a) { const m = mean(a), s = std(a) || 1e-12; const n = a.length; return { skew: a.reduce((t, x) => t + ((x - m) / s) ** 3, 0) / n, kurt: a.reduce((t, x) => t + ((x - m) / s) ** 4, 0) / n }; }
export function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
export function normInv(p) { // Acklam
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572], c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425; let q, r; if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// Per-trade (not annualised) Sharpe of a return series.
export const sharpe = r => { const s = std(r); return s ? mean(r) / s : 0; };
export function psr(r, srStar = 0) { const n = r.length; if (n < 10) return 0; const sr = sharpe(r), { skew, kurt } = moments(r); const den = Math.sqrt(Math.max(1e-9, 1 - skew * sr + (kurt - 1) / 4 * sr * sr)); return normCdf((sr - srStar) * Math.sqrt(n - 1) / den); }
// Deflated Sharpe: PSR against the expected best Sharpe from `trials` independent tries.
export function dsr(r, trials = 1) { const n = r.length; if (trials <= 1) return psr(r, 0); const g = 0.5772156649; const srStar = Math.sqrt(1 / n) * ((1 - g) * normInv(1 - 1 / trials) + g * normInv(1 - 1 / (trials * Math.E))); return psr(r, srStar); }
export const logloss = (p, y) => -(y * Math.log(Math.min(1 - 1e-6, Math.max(1e-6, p))) + (1 - y) * Math.log(Math.min(1 - 1e-6, Math.max(1e-6, 1 - p))));
// ---------- Inference for the strict validator (tools/validate.mjs) ----------
// Seeded RNG (mulberry32) so every bootstrap is reproducible.
export function mulberry32(seed = 1) { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// Newey-West (Bartlett kernel, lag L) standard error of the MEAN of a serially correlated series.
export function neweyWestSE(series, L = 10) {
  const T = series.length; if (T < 3) return NaN; const m = mean(series); const x = new Float64Array(T); for (let i = 0; i < T; i++) x[i] = series[i] - m;
  L = Math.min(L, T - 1); let v = 0; for (let i = 0; i < T; i++) v += x[i] * x[i]; v /= T;
  for (let l = 1; l <= L; l++) { let g = 0; for (let i = l; i < T; i++) g += x[i] * x[i - l]; v += 2 * (1 - l / (L + 1)) * g / T; }
  return Math.sqrt(Math.max(v, 0) / T);
}
// Politis-Romano stationary bootstrap index generator: geometric blocks with mean length `meanBlock`, circular.
function sbIndices(T, p, rnd, out) { let i = Math.floor(rnd() * T); for (let t = 0; t < T; t++) { out[t] = i; i = rnd() < p ? Math.floor(rnd() * T) : (i + 1 === T ? 0 : i + 1); } return out; }
export function stationaryBootstrap(series, meanBlock = 15, reps = 1000, statFn = mean, seed = 1) {
  const T = series.length; if (T < 2) return { est: statFn(Array.from(series)), se: NaN, ci: [NaN, NaN], reps: 0 };
  const rnd = mulberry32(seed), p = 1 / Math.max(1, meanBlock), idx = new Int32Array(T), buf = new Array(T), stats = new Array(reps);
  for (let r = 0; r < reps; r++) { sbIndices(T, p, rnd, idx); for (let t = 0; t < T; t++) buf[t] = series[idx[t]]; stats[r] = statFn(buf); }
  const s = stats.slice().sort((a, b) => a - b), q = f => s[Math.min(reps - 1, Math.max(0, Math.floor(f * reps)))];
  return { est: statFn(Array.from(series)), se: std(stats), ci: [q(0.025), q(0.975)], reps };
}
// White's Reality Check. `matrix` is T rows x K columns of performance differentials vs the benchmark (e.g. daily excess return).
// Each column is demeaned, bootstrapped with SHARED stationary-bootstrap indices; p = P(max_k sqrt(T)*mean*_k >= observed max_k sqrt(T)*mean_k).
export function spaPValue(matrix, { meanBlock = 15, reps = 1000, seed = 7 } = {}) {
  const T = matrix.length, K = T ? matrix[0].length : 0; if (T < 5 || !K) return 1;
  const mu = new Float64Array(K); for (let t = 0; t < T; t++) for (let k = 0; k < K; k++) mu[k] += matrix[t][k] / T;
  const X = new Float64Array(T * K); for (let t = 0; t < T; t++) for (let k = 0; k < K; k++) X[t * K + k] = matrix[t][k] - mu[k];
  let obs = -Infinity; for (let k = 0; k < K; k++) obs = Math.max(obs, Math.sqrt(T) * mu[k]);
  const rnd = mulberry32(seed), p = 1 / Math.max(1, meanBlock), idx = new Int32Array(T), sum = new Float64Array(K); let ge = 0;
  for (let r = 0; r < reps; r++) {
    sbIndices(T, p, rnd, idx); sum.fill(0);
    for (let t = 0; t < T; t++) { const o = idx[t] * K; for (let k = 0; k < K; k++) sum[k] += X[o + k]; }
    let mx = -Infinity; for (let k = 0; k < K; k++) { const v = sum[k] / Math.sqrt(T); if (v > mx) mx = v; }
    if (mx >= obs) ge++;
  }
  return (ge + 1) / (reps + 1);
}
