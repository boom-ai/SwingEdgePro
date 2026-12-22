// Corporate-action repair for raw NSE prices (the public files are unadjusted), plus the non-stock filter.
//
// Why price alone is enough: NSE price bands cap a stock's move at 20% a day, so an opening print more than 22% below the last close
// (28% used here, for F&O names without a band) is not trading, it is a split, bonus, rights issue or demerger. The old rule also demanded a
// volume spike and an exact ratio at BOTH open and close; on the last year of real data it missed about three quarters of them (TECHM, LICI,
// VEDL, METROPOLIS...), and every miss looked like an instant -50% to -90% loss.
export const RATIOS = [1.25, 4 / 3, 1.5, 5 / 3, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100];
const DAY = 864e5, near = (r, tol) => { let b = null; for (const R of RATIOS) { const e = Math.abs(r / R - 1); if (e <= tol && (!b || e < b.e)) b = { R, e }; } return b?.R ?? null; };
// Mutates bars ({t?,o,h,l,c,v}); returns [{i, ratio, kind}]. Earlier prices are divided by the ratio, earlier volumes multiplied.
export function adjustSplits(bars) {
  const found = [];
  for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1].c, { o, c, v } = bars[i]; if (!(p > 0 && o > 0 && c > 0)) continue;
    const r = p / o, longGap = bars[i].t != null && bars[i - 1].t != null && bars[i].t - bars[i - 1].t > 20 * DAY;
    if (r >= 1.28) {
      const R = near(r, 0.08);
      if (longGap && !R && r < 3) continue;                         // back from a long suspension at a lower price: a real loss, keep it
      found.push({ i, ratio: R ?? r, kind: R ? 'split' : 'demerger' }); // no clean ratio (demerger, rights, combined action): neutralise the overnight gap itself
    } else if (r >= 1.21) {                                         // 1:4 bonus zone overlaps genuine 20% crashes: needs volume and an open/close that is not a circuit lock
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
