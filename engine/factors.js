// Hidden multi-factor layer. Every factor -> [-1,1], 0 = neutral/missing. Causal: uses bars up to now only.
import { ema, rsi, atr, macd, adx, bbands, vwap, roc, last, tanh, clamp, sma } from './indicators.js';
export const FACTOR_NAMES = ['trend', 'momentum', 'rsiZone', 'macdHist', 'adxTrend', 'breakout', 'volSurge', 'relStrength', 'squeeze', 'delivery', 'valuation', 'quality', 'flows', 'news', 'vwapPos', 'orb', 'gapQuality'];
const vs = (x, s) => Number.isFinite(x) ? tanh(x / s) : 0;
// ctx: {daily:[bars], intraday?:[bars], fund?:{pe,pb,sectorPe,sectorPb,roe,epsGrowth}, flows?:{fiiNet,diiNet,bulkBuy,promoterChg}, news?:{score}, delivPct?, mkt?:{ret20}}
export function computeFactors(ctx) {
  const d = ctx.daily, c = d.map(b => b.c), n = c.length, f = Object.fromEntries(FACTOR_NAMES.map(k => [k, 0]));
  if (n < 60) return { x: f, atr: NaN, coverage: 0 };
  const e = p => last(ema(c, p)), px = last(c), A = last(atr(d)), vol = d.map(b => b.v);
  const align = [[10, 20], [20, 50], [50, 100], [100, 200]].filter(([a, b]) => n > b).map(([a, b]) => e(a) > e(b) ? 1 : -1);
  f.trend = align.length ? (align.reduce((s, x) => s + x, 0) / align.length) * (px > e(20) ? 1 : 0.5) : 0;
  f.momentum = (vs(roc(c, 20), 0.12) * 0.5 + vs(roc(c, Math.min(60, n - 1)), 0.3) * 0.5);
  const r = last(rsi(c)); f.rsiZone = Number.isFinite(r) ? clamp(1 - Math.abs(r - 62) / 22) : 0; // sweet spot ~ 55-70, penalise exhaustion/weakness
  f.macdHist = vs(last(macd(c).hist) / px, 0.006);
  const ax = last(adx(d)); f.adxTrend = Number.isFinite(ax) ? clamp((ax - 20) / 20) * (f.trend >= 0 ? 1 : -1) : 0;
  const hh = Math.max(...d.slice(-55, -1).map(b => b.h)); f.breakout = clamp((px - hh) / (A || 1) * 0.8 + 0.2);
  const av = sma(vol, 20)[n - 2]; f.volSurge = av ? tanh(Math.log((vol[n - 1] || 1) / av)) : 0;
  const m20 = ctx.mkt?.ret20 ?? 0; f.relStrength = vs(roc(c, 20) - m20, 0.1);
  const bb = bbands(c), w = bb.map(b => b.w).filter(Number.isFinite), wl = w[w.length - 1], wmin = Math.min(...w.slice(-120)); f.squeeze = Number.isFinite(wl) && wl <= wmin * 1.15 ? 0.6 : -0.1;
  if (Number.isFinite(ctx.delivPct)) f.delivery = clamp((ctx.delivPct - 40) / 30);
  const fu = ctx.fund; if (fu) {
    const rel = (a, b) => a > 0 && b > 0 ? clamp(-(Math.log(a / b)) / 0.7) : 0; // cheaper than sector => positive
    f.valuation = (rel(fu.pe, fu.sectorPe) + rel(fu.pb, fu.sectorPb)) / 2;
    f.quality = clamp(((fu.roe ?? 12) - 12) / 15 * 0.6 + (fu.epsGrowth ?? 0) / 40 * 0.4);
  }
  const fl = ctx.flows; if (fl) f.flows = clamp(((fl.fiiNet ?? 0) + (fl.diiNet ?? 0)) / 500 + (fl.bulkBuy ? 0.4 : 0) + (fl.promoterChg ?? 0) / 2);
  if (ctx.news) f.news = clamp(ctx.news.score ?? 0);
  const ib = ctx.intraday; if (ib && ib.length >= 3) {
    const vw = last(vwap(ib)), ip = last(ib).c; f.vwapPos = vs((ip - vw) / vw, 0.004);
    const orb = ib.slice(0, 3), oh = Math.max(...orb.map(b => b.h)), ol = Math.min(...orb.map(b => b.l)); f.orb = ip > oh ? clamp((ip - oh) / (A || 1) * 3 + 0.3) : ip < ol ? -0.5 : 0;
    f.gapQuality = vs((ib[0].o - d[n - 1].c) / d[n - 1].c, 0.015) * (ip >= ib[0].o ? 1 : -0.5);
  }
  const have = FACTOR_NAMES.filter(k => f[k] !== 0).length;
  return { x: f, atr: A, atrPct: A / px, price: px, coverage: have / FACTOR_NAMES.length };
}
