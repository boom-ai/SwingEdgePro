// Corporate-action repair for raw NSE prices (the public files are unadjusted), plus the non-stock filter.
//
// Why price alone is enough: NSE price bands cap a stock's move at 20% a day, so an opening print more than 22% below the last close
// (28% used here, for F&O names without a band) is not trading, it is a split, bonus, rights issue or demerger. The old rule also demanded a
// volume spike and an exact ratio at BOTH open and close; on the last year of real data it missed about three quarters of them (TECHM, LICI,
// VEDL, METROPOLIS...), and every miss looked like an instant -50% to -90% loss.
export const RATIOS = [1.25, 4 / 3, 1.5, 5 / 3, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100];
const DAY = 864e5, near = (r, tol) => { let b = null; for (const R of RATIOS) { const e = Math.abs(r / R - 1); if (e <= tol && (!b || e < b.e)) b = { R, e }; } return b?.R ?? null; };
// Mutates bars ({t?,o,h,l,c,v}); returns [{i, ratio, kind}]. Earlier prices are divided by the ratio, earlier volumes multiplied.
// ca: NSE's own actions for this stock, [{t (ex-date, UTC midnight), ratio (null = demerger/rights: size unknown)}], or null when the official list is unavailable.
export function adjustSplits(bars, ca = null) {
  const found = [], off = new Map();
  for (const a of ca ?? []) { const i = bars.findIndex(b => b.t >= a.t); if (i < 1 || bars[i].t - a.t > 10 * DAY) continue; const e = off.get(i); if (!e) off.set(i, { ratio: a.ratio, soft: a.ratio == null }); else { e.ratio = e.ratio && a.ratio ? e.ratio * a.ratio : e.ratio ?? a.ratio; e.soft ||= a.ratio == null; } }
  for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1].c, { o, c, v } = bars[i]; if (!(p > 0 && o > 0 && c > 0)) continue;
    const x = off.get(i), q = p / o;
    if (x?.ratio && q / x.ratio > 0.75 && q / x.ratio < 1.35) { found.push({ i, ratio: x.ratio, kind: 'split' }); continue; } // official ratio, and the price agrees
    if (x?.soft && q > 1.05) { found.push({ i, ratio: q, kind: 'demerger' }); continue; }
    const r = p / o, longGap = bars[i].t != null && bars[i - 1].t != null && bars[i].t - bars[i - 1].t > 20 * DAY;
    if (r >= 1.28) {
      const R = near(r, 0.08);
      if (longGap && !R && r < 3) continue;                         // back from a long suspension at a lower price: a real loss, keep it
      found.push({ i, ratio: R ?? r, kind: R ? 'split' : 'demerger' }); // no clean ratio (demerger, rights, combined action): neutralise the overnight gap itself
    } else if (r >= 1.21 && !ca) {                                         // 1:4 bonus zone overlaps genuine 20% crashes: needs volume and an open/close that is not a circuit lock. Only used without the official list (it once erased Adani Green's real crash of 21 Nov 2024)
      let sv = 0, m = 0; for (let j = Math.max(0, i - 20); j < i; j++) { sv += bars[j].v; m++; }
      const r2 = p / c, lock = Math.abs(c / p - 0.8) < 0.01 && Math.abs(o / c - 1) < 0.01;
      if (!lock && Math.abs(r / 1.25 - 1) <= 0.03 && Math.abs(r2 / 1.25 - 1) <= 0.03 && m && v >= 1.8 * sv / m) found.push({ i, ratio: 1.25, kind: 'split' });
    } else if (r <= 1 / 1.28) found.push({ i, ratio: r, kind: 'consolidation' }); // reverse split or relisting: never count it as a gain
  }
  let k = found.length - 1, f = 1;
  if (k >= 0) for (let i = bars.length - 1; i >= 0; i--) { while (k >= 0 && found[k].i === i + 1) { f *= found[k].ratio; k--; } if (f !== 1) { const b = bars[i]; b.o /= f; b.h /= f; b.l /= f; b.c /= f; b.v *= f; } }
  return found;
}
// ETFs trade in the same EQ series as stocks. Liquid-fund, gold, silver and index ETFs are not swing "stocks" and used to be eligible.
const ETF_RE = /(BEES|I?ETF|ETFS|IETF|CASE|SILVER\w*|TATSILV|SLVR|LIQ\w*(ADD|ETF|PLUS|1)?)$|^(LIQUID|SILVER|GOLD(1|ADD|CASE|BETA|ETF|IETF|AXIS)|NIFTY|QNIFTY|BANKNIFTY|SENSEX|MIDCAP$|NV20|MOM\d|MON100|MAFANG|MOREALTY$|MODEFENCE$|MOCAPITAL$|MOVALUE$|MOQUALITY$|MOLOWVOL$|MOMENTUM\d|PSUBANK|HNGSNG|MAHKTECH|IVZIN|LICMF|ALPHA$|IVALUE$|CONS$|ENERGY$|TOP\d+ADD|SBISILVER)|(TATAGOLD|HDFCGOLD|DECNGOLD|QGOLDHALF|GROWWGOLD|AXISGOLD|HDFCNIFTY|HDFCSILVER)$|(ADD|AXIS|BETA)$/;
// Fund names without an obvious pattern (found through their renames: KOTAKIT > IT, SBIETFIT > SBIIT, MANXT50 > NEXT50 ...).
const FUNDS = new Set('IT MNC QUALITY30 LOWVOL LOWVOL1 NEXT50 ESG BFSI MAKEINDIA HDFCNIFBAN HDFCSENSEX HDFCNEXT50 HDFCNIF100 SDL24BEES GROWWEV GROWWDEFNC SBICONS SBIIT SBIQUALITY SBI10YGILT SBIGOLD SBINIFTY50 SBIBANKNIF SBINEXT50 SBIEQLWT50 SMALLGROWW MOMID100 MONIFTY MOSMALL250 MULTICAP TECH FINIETF GOLDSHARE HEALTHY'.split(' '));
const NOT_FUND = new Set(['PRAXIS', 'SILVERTUC']); // real companies whose names look like funds
export const isFund = sym => !NOT_FUND.has(sym) && (FUNDS.has(sym) || ETF_RE.test(sym));
// NSE's corporate-action text -> price ratio. 'Bonus 1:4' = 1.25; 'From Rs 10/- ... To Re 1/-' = 10; null = demerger/rights/scheme; undefined = no effect on the share price.
export function parseAction(sub) {
  if (/ncrps|ncd|debenture|preference/i.test(sub)) return undefined; let r = 1, hit = false;
  for (const m of sub.matchAll(/bonus\s*(?:issue)?\s*(\d+)\s*:\s*(\d+)/gi)) { r *= 1 + m[1] / m[2]; hit = true; }
  if (/split|sub-?\s*division|consolidation/i.test(sub)) { const m = sub.match(/from\s*r[se]\.?\s*([\d.]+).*?to\s*r[se]\.?\s*([\d.]+)/i); if (m && +m[1] > 0 && +m[2] > 0) { r *= m[1] / m[2]; hit = true; } }
  return hit ? r : /demerger|rights|scheme|arrangement/i.test(sub) ? null : undefined;
}
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export const nseDate = s => { const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s ?? ''); return m ? Date.UTC(+m[3], MON[m[2].toLowerCase()], +m[1]) : NaN; };
export function actionMap(ca) { const by = new Map(); for (const [sym, ex, sub] of ca) { const t = nseDate(ex), ratio = parseAction(sub); if (!(t > 0) || ratio === undefined) continue; if (!by.has(sym)) by.set(sym, []); if (!by.get(sym).some(a => a.t === t && a.ratio === ratio)) by.get(sym).push({ t, ratio }); } return by; }
// Official renames [old, new, 'dd-MON-yyyy']: joins the old symbol's bars to the new one when the old series stops before the new one starts.
export function joinRenames(stocks, renames) {
  const by = new Map(stocks.map(s => [s.symbol, s])), pairs = [];
  for (const [a, b, d] of renames.map(r => [r[0], r[1], nseDate(r[2])]).filter(r => r[2] > 0).sort((x, y) => x[2] - y[2])) { const A = by.get(a), B = by.get(b); if (!A || !B || A === B) continue; const e = A.daily.at(-1).t, s = B.daily[0].t; if (e < s && Math.abs(s - d) < 40 * DAY && s - e < 40 * DAY) { B.daily = [...A.daily, ...B.daily]; by.delete(a); pairs.push([a, b, new Date(s).toISOString().slice(0, 10)]); } }
  return { stocks: [...by.values()], pairs };
}
// Symbol changes without a rename list: one symbol's last session is directly followed by a brand-new symbol opening within 4% of its close at a similar
// turnover, and the match is unique both ways. Used so renamed companies keep their history (and are not scored as delisted with a -20% haircut).
export function stitchRenames(stocks, dates) {
  const ix = new Map(dates.map((t, i) => [t, i])), N = dates.length, starts = new Map(), pairs = [];
  for (const s of stocks) { const i = ix.get(s.daily[0].t); if (i > 0) { if (!starts.has(i)) starts.set(i, []); starts.get(i).push(s); } }
  const to = (b, a, z) => { const x = b.slice(a, z); return x.reduce((q, y) => q + y.c * y.v, 0) / (x.length || 1); };
  const cand = []; for (const s of stocks) { const e = ix.get(s.daily.at(-1).t); if (e >= N - 1) continue; const last = s.daily.at(-1).c, tA = to(s.daily, -20);
    for (const n of starts.get(e + 1) ?? []) { const r = n.daily[0].o / last, q = to(n.daily, 0, 5) / (tA || 1); if (n !== s && Math.abs(r - 1) <= 0.04 && q > 0.2 && q < 5) cand.push([s, n]); } }
  const cnt = new Map(); for (const [a, b] of cand) for (const x of [a, b]) cnt.set(x, (cnt.get(x) ?? 0) + 1);
  const drop = new Set(); for (const [a, b] of cand.sort((x, y) => x[1].daily[0].t - y[1].daily[0].t)) if (cnt.get(a) === 1 && cnt.get(b) <= 2 && (cnt.get(b) === 1)) { b.daily = [...a.daily, ...b.daily]; drop.add(a); pairs.push([a.symbol, b.symbol, new Date(dates[ix.get(a.daily.at(-1).t) + 1]).toISOString().slice(0, 10)]); }
  return { stocks: stocks.filter(s => !drop.has(s)), pairs };
}
