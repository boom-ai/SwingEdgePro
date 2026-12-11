// Strict, leak-free portfolio backtest core (used by tools/validate.mjs and engine/test/validate.test.js).
// Timing: signals use features at the close of day d; entry at the OPEN of day d+1; exits from bar d+1 onward. Nothing about the future gates a sample.
import { seriesFeatures, marketSeries, percentRanks, topIndustries } from './features2.js';
import { RULES2, RULE_NAMES, LEVELS_V2, GATES, gateOn, normGate } from './strategies.js';
import { neweyWestSE, spaPValue, mulberry32, mean } from './stats.js';

export const CFG = { maxPos: 5, maxNotional: 0.20, sectorCap: 2, riskPerTrade: 0.01, baseCost: 0.0025, warm: 252, topK: 40, gapChase: 0.5, nwLag: 10, purge: 10, blocks: 8, testDays: 1008 };
const SPLITS = [1.25, 4 / 3, 1.5, 2, 2.5, 3, 4, 5, 10, 20];

// ---------- corporate actions ----------
// A bar whose prevClose/open AND prevClose/close both sit within 3% of a common split ratio, with |log(c/prevClose)|>0.18, is a split/bonus: earlier o,h,l,c are divided by the ratio, earlier v multiplied.
// Needs volume confirmation (>=1.8x avg20) and is not fooled by a 20% lower circuit. Genuine gaps (incl. future ones) are left alone. Mutates bars; returns [{i, ratio}].
export function adjustSplits(bars) {
  const found = []; for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1].c, o = bars[i].o, c = bars[i].c; if (!(p > 0 && o > 0 && c > 0) || Math.abs(Math.log(c / p)) <= 0.18) continue;
    const r1 = p / o, r2 = p / c; const R = SPLITS.find(r => Math.abs(r1 / r - 1) <= 0.03 && Math.abs(r2 / r - 1) <= 0.03); if (!R) continue;
    // Volume confirmation: a real split/bonus day trades >= 1.8x its prior-20-bar average volume (a lower-circuit lock does not).
    let sv = 0, m = 0; for (let j = Math.max(0, i - 20); j < i; j++) { sv += bars[j].v; m++; } if (!(m && bars[i].v >= 1.8 * sv / m)) continue;
    // 4:5 bonus (1.25) vs a 20% lower-circuit lock (c/prevC ~ 0.80 with o ~ c): never adjust a circuit.
    if (R === 1.25 && Math.abs(c / p - 0.8) < 0.01 && Math.abs(o / c - 1) < 0.01) continue;
    found.push({ i, ratio: R });
  }
  if (!found.length) return found;
  let k = found.length - 1, f = 1; for (let i = bars.length - 1; i >= 0; i--) {
    if (k >= 0 && found[k].i === i + 1) { f *= found[k].ratio; k--; }
    if (f !== 1) { const b = bars[i]; b.o /= f; b.h /= f; b.l /= f; b.c /= f; b.v *= f; }
  }
  return found;
}

// ---------- costs ----------
export const slipPerSide = turn => turn < 20e7 ? 0.0015 : turn < 100e7 ? 0.0007 : 0.0003;
export const roundTripCost = (turn, mult = 1) => mult * (CFG.baseCost + 2 * slipPerSide(turn));

// ---------- one trade ----------
// pos = signal bar index in S.bars. Returns {trade} or {skip:'noNext'|'gapChase'|'gapDown'|'badRisk'}.
export const DELIST_HAIRCUT = 0.8;
export function tradeFromSignal(S, pos, [s, t, H], N) {
  const bars = S.bars, nb = bars[pos + 1], atr = S.f.atr14[pos], cl = bars[pos].c;
  if (!nb || S.di[pos + 1] !== S.di[pos] + 1) return { skip: 'noNext' };
  const risk = s * atr; if (!(risk > 0)) return { skip: 'badRisk' };
  const entry = nb.o, stop0 = cl - risk;
  if (entry > cl + CFG.gapChase * risk) return { skip: 'gapChase' };
  if (entry < stop0) return { skip: 'gapDown' };
  const stop = entry - risk, target = t == null ? Infinity : entry + Math.max(t * atr, 1.8 * risk);
  let xp = NaN, xj = -1;
  for (let j = pos + 1; j <= pos + H; j++) {
    const b = bars[j]; if (!b) { xj = j - 1; xp = bars[xj].c; if (N != null && S.di[xj] < N - 5) xp *= DELIST_HAIRCUT; break; } // bars ran out before a stock-level exit: delisted/suspended -> -20% haircut (not applied when the data simply ends)
    if (b.o <= stop) { xp = b.o; xj = j; break; }
    if (b.l <= stop) { xp = stop; xj = j; break; }
    if (b.h >= target) { xp = target; xj = j; break; }
    if (j === pos + H) { xp = b.c; xj = j; }
  }
  const gross = (xp - entry) / risk, costR = roundTripCost(S.f.turnover20[pos]) * entry / risk;
  const costF = roundTripCost(S.f.turnover20[pos]), w = Math.min(CFG.riskPerTrade * entry / risk, CFG.maxNotional); // notional cap: <=20% of equity per position
  return { trade: { e: S.di[pos + 1], x: S.di[xj], sig: S.di[pos], pe: pos + 1, xj, entry, exit: xp, gross, costR, costF, w, R: gross - costR } };
}

// ---------- data prep ----------
const FKEYS = ['atr14', 'atrRatio', 'ema20', 'ema50', 'ema200', 'sma50', 'sma200', 'nh', 'mom61', 'mom31', 'r5', 'r20', 'vol60', 'hi20prev', 'volRatio', 'dz', 'turnover20'];
export function prepare(stocks, { log = () => {}, warm = CFG.warm, seed = 11 } = {}) {
  const dates = [...new Set(stocks.flatMap(s => s.daily.map(b => b.t)))].sort((a, b) => a - b), N = dates.length, ix = new Map(dates.map((t, i) => [t, i]));
  let nSplit = 0; const S = [], splitCounts = {};
  for (const st of stocks) {
    const bars = st.daily.map(b => ({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, d: b.d ?? null })).filter(b => b.c > 0 && b.o > 0 && b.h > 0 && b.l > 0);
    const keep = st.daily.filter(b => b.c > 0 && b.o > 0 && b.h > 0 && b.l > 0); if (bars.length < 60) continue;
    for (const x of adjustSplits(bars)) { nSplit++; splitCounts[x.ratio.toFixed(2)] = (splitCounts[x.ratio.toFixed(2)] ?? 0) + 1; }
    const di = new Int32Array(bars.length); for (let i = 0; i < bars.length; i++) di[i] = ix.get(keep[i].t);
    const sec = st.sector && st.sector !== 'NA' ? st.sector : null;
    S.push({ symbol: st.symbol, sector: sec, bars, di, f: seriesFeatures(bars) });
  }
  log(`features: ${S.length} stocks x ${N} dates, ${nSplit} split/bonus adjustments ${JSON.stringify(splitCounts)}`);
  const mkt = marketSeries(S, N);
  const gates = {}; for (const g of GATES) { const a = new Uint8Array(N); for (let d = 0; d < N; d++) a[d] = gateOn(g, { idx: mkt.idx[d], sma200: mkt.sma200[d], breadth50: mkt.breadth50[d], ew24m: mkt.ew24m[d], ew21d: mkt.ew21d[d] }) ? 1 : 0; gates[g] = a; }
  const liqK = Array.from({ length: N }, () => []), liqP = Array.from({ length: N }, () => []);
  for (let k = 0; k < S.length; k++) { const { f, di } = S[k]; for (let i = 0; i < di.length; i++) if (f.liq[i] && di[i] >= warm) { liqK[di[i]].push(k); liqP[di[i]].push(i); } }
  return { N, dates, S, mkt, gates, liqK, liqP, seed, splitCounts };
}

// Per-date candidate lists per rule (top K by score) + a seeded-random baseline list of eligible liquid stocks. cands[rule][d] = [[k,pos,score],...]
export function buildSignals(D, { warm = CFG.warm, K = CFG.topK, log = () => {}, includeLast = false } = {}) { // includeLast: also the newest date (live use; backtests stop one day early because entry is the next open)
  const { N, S, mkt } = D, cands = { baseline: new Array(N), baseline2: new Array(N) }; for (const r of RULE_NAMES) cands[r] = new Array(N);
  const row = {}; let done = 0;
  for (let d = warm; d < (includeLast ? N : N - 1); d++) {
    const ks = D.liqK[d], ps = D.liqP[d], m = ks.length; for (const r of [...RULE_NAMES, 'baseline', 'baseline2']) cands[r][d] = [];
    if (m < 10) continue;
    const mom = new Float64Array(m), sec = new Array(m), r5 = new Float64Array(m); for (let j = 0; j < m; j++) { const s = S[ks[j]]; mom[j] = s.f.mom61[ps[j]]; sec[j] = s.sector; r5[j] = s.f.r5[ps[j]]; }
    const pct = percentRanks(mom), top = topIndustries(sec, mom), lead = []; for (let j = 0; j < m; j++) if (pct[j] >= 0.7 && r5[j] === r5[j]) lead.push(r5[j]);
    lead.sort((a, b) => a - b); const ctx = { mktR20: mkt.ew20[d], leaderR5q20: lead.length >= 20 ? lead[Math.floor(0.2 * (lead.length - 1))] : NaN };
    const acc = {}; for (const r of RULE_NAMES) acc[r] = [];
    for (let j = 0; j < m; j++) {
      const s = S[ks[j]], p = ps[j]; for (const key of FKEYS) row[key] = s.f[key][p]; row.c = s.bars[p].c; row.pct61 = pct[j]; row.indTop = sec[j] != null && top.has(sec[j]);
      for (const r of RULE_NAMES) { const sc = RULES2[r](row, ctx); if (sc !== null && Number.isFinite(sc)) acc[r].push([ks[j], p, sc]); }
    }
    for (const r of RULE_NAMES) cands[r][d] = acc[r].sort((a, b) => b[2] - a[2]).slice(0, K);
    const rnd = mulberry32(D.seed * 100003 + d), ord = Array.from({ length: m }, (_, j) => j), out = []; for (let q = 0; q < Math.min(K, m); q++) { const j = q + Math.floor(rnd() * (m - q)); [ord[q], ord[j]] = [ord[j], ord[q]]; out.push([ks[ord[q]], ps[ord[q]], 0]); }
    cands.baseline[d] = out;
    const tr = []; for (let j = 0; j < m; j++) { const s = S[ks[j]], p = ps[j]; if (s.bars[p].c > s.f.sma200[p] && s.f.mom61[p] > 0) tr.push(j); } // stronger null: liquid, above SMA200, positive 6-1 momentum
    const o2 = []; for (let q = 0; q < Math.min(K, tr.length); q++) { const j = q + Math.floor(rnd() * (tr.length - q)); [tr[q], tr[j]] = [tr[j], tr[q]]; o2.push([ks[tr[q]], ps[tr[q]], 0]); } cands.baseline2[d] = o2; if (++done % 200 === 0) log(`signals: ${done} dates`);
  }
  return cands;
}

// ---------- portfolio ----------
// cands: per-date list [[k,pos,score]] (sorted by preference). opts: {levels:[s,t,H], gate, a, b}. Signals on days a..b-1 (b exclusive).
// Constraints: <=5 concurrent, no symbol twice, cooldown H days after exit, sector cap 2 (unknown sector uncapped).
export function runPortfolio(D, cands, { levels, gate = 'none', a, b }) {
  const { N, S } = D, H = levels[2], held = [], lastExit = new Map(), trades = [], skips = { gapChase: 0, gapDown: 0, noNext: 0, blocked: 0 }, g = D.gates[gate];
  b = Math.min(b ?? N - 1, N - 1);
  for (let d = a; d < b; d++) {
    const list = cands[d]; if (!list || !list.length || !g[d]) continue; const e = d + 1;
    for (let i = held.length - 1; i >= 0; i--) if (held[i].x < e) held.splice(i, 1);
    if (held.length >= CFG.maxPos) continue;
    for (const [k, pos] of list) {
      if (held.length >= CFG.maxPos) break;
      const sec = S[k].sector, le = lastExit.get(k);
      if (le !== undefined && e <= le + H) { skips.blocked++; continue; }
      if (held.some(h => h.k === k)) { skips.blocked++; continue; }
      if (sec && held.filter(h => h.sector === sec).length >= CFG.sectorCap) { skips.blocked++; continue; }
      const r = tradeFromSignal(S[k], pos, levels, N); if (!r.trade) { skips[r.skip] = (skips[r.skip] ?? 0) + 1; continue; }
      const t = r.trade; t.k = k; t.sector = sec; held.push(t); lastExit.set(k, t.x); trades.push(t);
    }
  }
  const daily = new Float64Array(N), occ = new Int32Array(N + 1);
  // Daily mark-to-market: weight w (1% risk sizing capped at 20% notional) x close-to-close change of each open position; entry day from the entry price, exit day to the exit price, costs on the exit day.
  for (const t of trades) { const { bars, di } = S[t.k]; for (let j = t.pe; j <= t.xj; j++) { const prev = j === t.pe ? t.entry : bars[j - 1].c, end = j === t.xj ? t.exit : bars[j].c; daily[di[j]] += t.w * (end / prev - 1); } daily[t.x] -= t.w * t.costF; occ[t.e]++; occ[t.x + 1]--; }
  for (let i = 1; i <= N; i++) occ[i] += occ[i - 1];
  return { trades, daily, occ, skips };
}

// ---------- performance ----------
const ANN = 252;
function curveStats(r) { // r: daily simple returns (compounded)
  let eq = 1, pk = 1, dd = 0, lg = 0, cum = 0, cpk = 0, ddR = 0; for (let i = 0; i < r.length; i++) { eq *= 1 + r[i]; pk = Math.max(pk, eq); dd = Math.max(dd, 1 - eq / pk); lg += Math.log(1 + r[i]); cum += r[i] / CFG.riskPerTrade; cpk = Math.max(cpk, cum); ddR = Math.max(ddR, cpk - cum); }
  const cagr = r.length ? Math.exp(lg * ANN / r.length) - 1 : 0; return { cagr, maxDDpct: dd, maxDDR: ddR, calmar: dd > 0 ? cagr / dd : 0 };
}
export const nwT = (x, L = CFG.nwLag) => { const se = neweyWestSE(x, L); return se > 0 ? mean(Array.from(x)) / se : 0; };
// run/base: runPortfolio results. [a,b): evaluation window. blocks: [[a0,b0],...] fold edges.
export function summarize(run, base, a, b, blocks = [], { base2 = null, mkt = null } = {}) {
  const tr = run.trades.filter(t => t.x >= a && t.x < b), n = tr.length, R = tr.map(t => t.R);
  const gains = R.filter(x => x > 0).reduce((s, x) => s + x, 0), losses = -R.filter(x => x < 0).reduce((s, x) => s + x, 0);
  const r = run.daily.subarray(a, b), br = base.daily.subarray(a, b), diff = new Float64Array(r.length); for (let i = 0; i < r.length; i++) diff[i] = r[i] - br[i];
  const cs = curveStats(r), m = mean(Array.from(r)), se = neweyWestSE(r, CFG.nwLag), dm = mean(Array.from(diff)), dse = neweyWestSE(diff, CFG.nwLag);
  let inMkt = 0, pos = 0; for (let i = a; i < b; i++) { if (run.occ[i] > 0) inMkt++; pos += run.occ[i]; }
  let pairedT2 = NaN, alpha = NaN, beta = NaN, alphaT = NaN;
  if (base2) { const d2 = new Float64Array(r.length), b2 = base2.daily.subarray(a, b); for (let i = 0; i < r.length; i++) d2[i] = r[i] - b2[i]; pairedT2 = nwT(d2); }
  if (mkt) { const mm = mkt.subarray(a, b), mr = mean(Array.from(mm)); let cv = 0, vr = 0; for (let i = 0; i < r.length; i++) { cv += (r[i] - m) * (mm[i] - mr); vr += (mm[i] - mr) ** 2; } beta = vr > 0 ? cv / vr : 0; const res = new Float64Array(r.length); for (let i = 0; i < r.length; i++) res[i] = r[i] - beta * mm[i]; alpha = mean(Array.from(res)) * ANN; alphaT = nwT(res); } // alpha = annualised intercept of r_d on the EW market return; t via Newey-West on r - beta*mkt
  const folds = blocks.filter(([fa]) => fa < b).map(([fa, fb]) => { const ft = tr.filter(t => t.e >= fa && t.e < fb); return { n: ft.length, meanR: ft.length ? mean(ft.map(t => t.R)) : 0, ret: run.daily.subarray(fa, Math.min(fb, b)).reduce((s, x) => s + x, 0) }; });
  const tau = 0.05, mA = m * ANN, seA = se * ANN;
  return { n, signalDates: new Set(tr.map(t => t.sig)).size, meanR: n ? mean(R) : 0, meanR15: n ? mean(tr.map(t => t.gross - 1.5 * t.costR)) : 0, win: n ? R.filter(x => x > 0).length / n : 0, pf: losses > 0 ? gains / losses : gains > 0 ? 99 : 0,
    ret: r.reduce((s, x) => s + x, 0), cagr: cs.cagr, maxDDpct: cs.maxDDpct, maxDDR: cs.maxDDR, calmar: cs.calmar, timeInMarket: inMkt / (b - a || 1), avgPos: pos / (b - a || 1),
    nwT: se > 0 ? m / se : 0, annRet: mA, annSE: seA, pairedMean: dm * ANN, pairedSE: dse * ANN, pairedT: dse > 0 ? dm / dse : 0, pairedT2, alpha, beta, alphaT, folds,
    score: mA * tau * tau / (tau * tau + seA * seA) - 2 * seA, _daily: r, _diff: diff };
}

// ---------- guardrails + selection ----------
export const GUARD = { minTrades: 150, minDates: 60, foldPosShare: 0.6, foldFloor: -0.15, foldMinTrades: 15, meanR: 0.10, meanR15: 0.03, pf: 1.15, maxDDR: 15, nwT: 2.0, pairedT: 1.5, spa: 0.10, switchR: 0.05 };
export function guardrails(r) {
  const fv = (r.folds ?? []).map(f => f.n < GUARD.foldMinTrades ? 0 : f.meanR), pos = fv.length ? fv.filter(x => x > 0).length / fv.length : 0, worst = fv.length ? Math.min(...fv) : 0;
  const values = { trades: r.n, signalDates: r.signalDates, foldPosShare: pos, worstFold: worst, meanR: r.meanR, meanR15: r.meanR15, pf: r.pf, maxDDR: r.maxDDR, nwT: r.nwT, pairedT: r.pairedT, pairedT2: r.pairedT2, alphaT: r.alphaT, spaP: r.spaP ?? 1 };
  const pass = { trades: r.n >= GUARD.minTrades && r.signalDates >= GUARD.minDates, folds: fv.length > 0 && pos >= GUARD.foldPosShare && worst >= GUARD.foldFloor, meanR: r.meanR >= GUARD.meanR, meanR15: r.meanR15 >= GUARD.meanR15, pf: r.pf >= GUARD.pf, maxDD: r.maxDDR <= GUARD.maxDDR, nwT: r.nwT >= GUARD.nwT, paired: r.pairedT >= GUARD.pairedT, paired2: (r.pairedT2 ?? 0) >= GUARD.pairedT, spa: (r.spaP ?? 1) <= GUARD.spa };
  return { values, pass, eligible: Object.values(pass).every(Boolean) };
}
export const keyOf = s => `${s.rule}|${s.levels}|${normGate(s.gate)}`;
const pick = r => ({ rule: r.rule, levels: r.levels, gate: r.gate });
// results: [{rule,levels,gate, ...summarize() fields, spaP}]. incumbent: {rule,levels,gate}|null. Pure; hysteresis across nights is applyHysteresis().
export function chooseStrategy(results, incumbent) {
  const el = results.map(r => ({ r, g: guardrails(r) })).filter(x => x.g.eligible).map(x => x.r).sort((a, b) => b.score - a.score);
  const inc = incumbent ? results.find(r => keyOf(r) === keyOf(incumbent)) : null, incOk = !!inc && el.includes(inc);
  const ranked = el.map(keyOf);
  if (incOk) {
    const ch = el.find(r => r !== inc);
    if (ch && ch.score > inc.score) {
      const dd = ch._daily && inc._daily ? Array.from(ch._daily, (x, i) => x - inc._daily[i]) : null, t = dd ? nwT(dd) : Infinity;
      if (ch.meanR - inc.meanR >= GUARD.switchR && t >= 1) return { mode: 'active', active: pick(ch), switched: true, incumbentEligible: true, reason: `challenger beats incumbent: +${(ch.meanR - inc.meanR).toFixed(2)}R mean, paired t ${t.toFixed(1)}`, ranked };
    }
    return { mode: 'active', active: pick(inc), switched: false, incumbentEligible: true, reason: 'kept: incumbent passes guardrails, no challenger beats it by the margin', ranked };
  }
  if (el.length) return { mode: 'active', active: pick(el[0]), switched: !!incumbent, incumbentEligible: false, reason: incumbent ? 'incumbent no longer eligible; best eligible challenger' : 'no incumbent; best eligible combo', ranked };
  return { mode: 'paused', active: null, switched: false, incumbentEligible: false, reason: 'paused: no combo passes the guardrails', ranked };
}
// Nightly hysteresis: a different strategy must qualify 5 consecutive nights; a voluntary switch (incumbent still eligible) also needs a 30-day dwell.
export function applyHysteresis(decision, prev, now = new Date().toISOString(), { streakNeeded = 5, dwellDays = 30 } = {}) {
  const prevActive = prev?.mode === 'active' ? prev.active : null, base = { pendingKey: null, pendingSince: null, streak: 0, lastChangeAt: prev?.lastChangeAt ?? null }, changes = [...(prev?.changes ?? [])];
  if (decision.mode === 'paused') {
    if (prevActive) changes.push({ at: now, from: keyOf(prevActive), to: null, reason: decision.reason });
    return { mode: 'paused', active: null, reason: decision.reason, ...base, lastChangeAt: prevActive ? now : base.lastChangeAt, changes: changes.slice(-30) };
  }
  const key = keyOf(decision.active);
  if (prevActive && keyOf(prevActive) === key) return { mode: 'active', active: prevActive, reason: decision.reason, ...base, changes: changes.slice(-30) };
  const streak = prev?.pendingKey === key ? (prev.streak ?? 0) + 1 : 1, since = prev?.pendingKey === key ? prev.pendingSince : now;
  const dwellOk = !prevActive || !decision.incumbentEligible || !prev.lastChangeAt || (Date.parse(now) - Date.parse(prev.lastChangeAt)) / 864e5 >= dwellDays;
  if (streak >= streakNeeded && dwellOk) { changes.push({ at: now, from: prevActive ? keyOf(prevActive) : null, to: key, reason: decision.reason }); return { mode: 'active', active: decision.active, reason: decision.reason, pendingKey: null, pendingSince: null, streak: 0, lastChangeAt: now, changes: changes.slice(-30) }; }
  const why = `pending ${key}: streak ${streak}/${streakNeeded}${dwellOk ? '' : ', dwell < ' + dwellDays + 'd'}`;
  if (prevActive && decision.incumbentEligible) return { mode: 'active', active: prevActive, reason: why, pendingKey: key, pendingSince: since, streak, lastChangeAt: base.lastChangeAt, changes: changes.slice(-30) };
  return { mode: 'paused', active: null, reason: why, pendingKey: key, pendingSince: since, streak, lastChangeAt: prevActive ? now : base.lastChangeAt, changes: (prevActive ? [...changes, { at: now, from: keyOf(prevActive), to: null, reason: why }] : changes).slice(-30) };
}

// ---------- orchestration ----------
export function windowBlocks(N, { warm = CFG.warm, testDays = CFG.testDays, nb = CFG.blocks } = {}) {
  const A = Math.max(warm, N - testDays), w = Math.floor((N - A) / nb), blocks = []; for (let i = 0; i < nb; i++) blocks.push([A + i * w, i === nb - 1 ? N : A + (i + 1) * w]); return { A, blocks };
}
export function runAll(D, cands, { log = () => {}, levels = LEVELS_V2 } = {}) {
  const runs = new Map(), A0 = CFG.warm; let c = 0, tot = (RULE_NAMES.length + 2) * GATES.length * Object.keys(levels).length;
  for (const gate of GATES) for (const [lv, L] of Object.entries(levels)) for (const rule of ['baseline', 'baseline2', ...RULE_NAMES]) { runs.set(`${rule}|${lv}|${gate}`, runPortfolio(D, cands[rule], { levels: L, gate, a: A0, b: D.N - 1 })); if (++c % 20 === 0) log(`portfolio runs ${c}/${tot}`); }
  return runs;
}
export function summarizeAll(D, runs, a, b, blocks, { spaReps = 1000, seed = 7 } = {}) {
  const out = []; for (const [key, run] of runs) { const [rule, levels, gate] = key.split('|'); if (rule.startsWith('baseline')) continue; out.push({ rule, levels, gate, ...summarize(run, runs.get(`baseline|${levels}|${gate}`), a, b, blocks, { base2: runs.get(`baseline2|${levels}|${gate}`), mkt: D.mkt.ret }) }); }
  const T = b - a, mat = Array.from({ length: T }, (_, t) => out.map(r => r._diff[t])); const p = spaPValue(mat, { reps: spaReps, seed }); for (const r of out) r.spaP = p; return { results: out, spaP: p };
}
// Honest nested evaluation of the selector: for block k>=3 (1-indexed), choose using only trades that EXIT before block k minus a purge, then trade the choice from flat in block k.
export function nestedSelector(D, cands, runs, A, blocks, { log = () => {}, spaReps = 500, levels = LEVELS_V2 } = {}) {
  const N = D.N, daily = new Float64Array(N), picks = [], allTrades = []; let incumbent = null;
  for (let k = 2; k < blocks.length; k++) {
    const [ba, bb] = blocks[k], cut = ba - CFG.purge, { results } = summarizeAll(D, runs, A, cut, blocks.slice(0, k), { spaReps });
    const dec = chooseStrategy(results, incumbent); incumbent = dec.mode === 'active' ? dec.active : null;
    const rec = { block: k + 1, from: new Date(D.dates[ba]).toISOString().slice(0, 10), mode: dec.mode, active: dec.active, reason: dec.reason, eligible: dec.ranked.length };
    if (dec.mode === 'active') { const run = runPortfolio(D, cands[dec.active.rule], { levels: levels[dec.active.levels], gate: dec.active.gate, a: ba, b: bb }); for (let i = 0; i < N; i++) daily[i] += run.daily[i]; allTrades.push(...run.trades); rec.n = run.trades.length; rec.meanR = run.trades.length ? mean(run.trades.map(t => t.R)) : 0; }
    picks.push(rec); log(`nested block ${k + 1}/${blocks.length}: ${dec.mode} ${dec.active ? keyOf(dec.active) : ''} (${dec.ranked.length} eligible)`);
  }
  const a = blocks[2][0], b = N, r = daily.subarray(a, b), cs = curveStats(r), R = allTrades.map(t => t.R), mk = D.mkt.ret.subarray(a, b);
  const se = neweyWestSE(r, CFG.nwLag);
  return { picks, window: [a, b], n: R.length, meanR: R.length ? mean(R) : 0, ret: r.reduce((s, x) => s + x, 0), cagr: cs.cagr, maxDDpct: cs.maxDDpct, maxDDR: cs.maxDDR, calmar: cs.calmar, nwT: se > 0 ? mean(Array.from(r)) / se : 0, flatDays: r.filter(x => x === 0).length / (r.length || 1),
    benchmarkEW: { ret: mk.reduce((s, x) => s + x, 0), ...curveStats(mk) }, pausedBlocks: picks.filter(p => p.mode === 'paused').length, _daily: r };
}
