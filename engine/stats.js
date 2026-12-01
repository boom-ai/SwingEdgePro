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
