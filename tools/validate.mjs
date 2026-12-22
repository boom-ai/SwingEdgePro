// Strict, leak-free portfolio backtest + strategy selector. Supersedes tools/research.mjs.
//   node tools/validate.mjs            (reads data/history.json.gz)
//   SNAP=path/snapshot.json node tools/validate.mjs     (snapshot {stocks:[{symbol,sector,daily:[{t,o,h,l,c,v}]}]})
// Env: STATE_DIR (default ./state), SPA_REPS (default 1000), NEST_REPS (default 500).
// Writes state/validation.json (full report) and state/strategy.json (decision incl. nightly hysteresis).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { fileURLToPath } from 'node:url'; import { dirname, join, resolve } from 'node:path';
import { storeToStocksFull, loadRef } from './lib.mjs';
import { prepare, buildSignals, runAll, summarizeAll, nestedSelector, windowBlocks, guardrails, chooseStrategy, applyHysteresis, keyOf, CFG } from '../engine/backtest.js';
import { normGate } from '../engine/strategies.js';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), stateDir = process.env.STATE_DIR ? resolve(process.env.STATE_DIR) : join(root, 'state'), t0 = Date.now();
const log = m => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
const gz = join(root, 'data/history.json.gz');
const stocks = process.env.SNAP ? JSON.parse(readFileSync(process.env.SNAP, 'utf8')).stocks : existsSync(gz) ? storeToStocksFull(JSON.parse(gunzipSync(readFileSync(gz))), loadRef(join(root, 'data/ref.json.gz'))) : null;
if (!stocks) { console.error('no data: need data/history.json.gz or SNAP=path'); process.exit(1); }
log(`loaded ${stocks.length} symbols`);
const D = prepare(stocks, { log });
const { A, blocks } = windowBlocks(D.N);
if (D.N < CFG.warm + 8 * 20 || A >= D.N - 8 * 20) { console.log(`insufficient history: ${D.N} sessions, need >= ${CFG.warm + 160}; nothing written`); process.exit(0); }
const iso = d => new Date(D.dates[Math.min(d, D.N - 1)]).toISOString().slice(0, 10);
log(`window ${iso(A)}..${iso(D.N - 1)}, ${blocks.length} blocks of ~${blocks[0][1] - blocks[0][0]} sessions`);
const cands = buildSignals(D, { log });
const runs = runAll(D, cands, { log });
const { results, spaP } = summarizeAll(D, runs, A, D.N, blocks, { spaReps: +process.env.SPA_REPS || 1000 });
log(`full-window summaries done; SPA p=${spaP.toFixed(3)}`);
const nested = nestedSelector(D, cands, runs, A, blocks, { log, spaReps: +process.env.NEST_REPS || 500 });
// Decision (+ nightly hysteresis) from the full window.
const sPath = join(stateDir, 'strategy.json'), prev = existsSync(sPath) ? JSON.parse(readFileSync(sPath, 'utf8')) : null;
const incumbent = prev?.active ? { ...prev.active, gate: normGate(prev.active.gate) } : null;
const dataDay = iso(D.N - 1); if (prev?.dataDay === dataDay && prev.pendingKey) prev.streak = Math.max(0, (prev.streak ?? 1) - 1); // code pushes re-run the same data day: not an extra night
const decision = chooseStrategy(results, prev?.mode === 'paused' ? null : incumbent), now = new Date().toISOString(), hyst = applyHysteresis(decision, prev?.mode === 'paused' ? { ...prev, active: null } : prev, now);
const clean = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));
const rows = results.map(r => ({ ...clean(r), guard: guardrails(r) })).sort((a, b) => b.score - a.score);
const top10 = rows.slice(0, 10).map(r => ({ rule: r.rule, levels: r.levels, gate: r.gate, score: +r.score.toFixed(4), eligible: r.guard.eligible, values: r.guard.values, pass: r.guard.pass }));
mkdirSync(stateDir, { recursive: true });
const report = { generatedAt: now, seconds: Math.round((Date.now() - t0) / 1000), symbols: D.S.length, renamesStitched: stocks.renames?.length ?? 0, splitAdjustmentsByRatio: D.splitCounts, sessions: D.N, from: iso(0), to: iso(D.N - 1), window: { from: iso(A), blocks: blocks.map(([a, b]) => [iso(a), iso(b - 1)]) }, spaP, decision, hysteresis: hyst,
  eligibleCount: rows.filter(r => r.guard.eligible).length, combos: rows, nested: { ...clean(nested), picks: nested.picks, window: nested.window.map(iso) },
  baselines: [...runs].filter(([k]) => k.startsWith('baseline')).map(([k, r]) => { const [, levels, gate] = k.split('|'); const n = r.trades.filter(t => t.x >= A); return { levels, gate, n: n.length, meanR: n.length ? n.reduce((s, t) => s + t.R, 0) / n.length : 0 }; }) };
writeFileSync(join(stateDir, 'validation.json'), JSON.stringify(report, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? null : v));
const strategy = { updatedAt: now, dataDay, mode: hyst.mode, active: hyst.active, reason: hyst.reason, pendingKey: hyst.pendingKey, pendingSince: hyst.pendingSince, streak: hyst.streak, lastChangeAt: hyst.lastChangeAt, spaP, guardrails: top10, changes: hyst.changes };
writeFileSync(sPath, JSON.stringify(strategy, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? null : v, 1));
const f = (x, d = 2) => Number.isFinite(x) ? x.toFixed(d) : 'na';
console.log(`strategy: ${hyst.mode} ${hyst.active ? keyOf(hyst.active) : ''} (${hyst.reason}); ${report.eligibleCount}/${results.length} combos eligible; SPA p=${f(spaP, 3)}`);
console.log(`nested selector: n=${nested.n} meanR=${f(nested.meanR)} ret=${f(nested.ret * 100, 1)}% maxDD=${f(nested.maxDDR, 1)}R nwT=${f(nested.nwT)} paused ${nested.pausedBlocks}/${nested.picks.length} blocks; EW benchmark ret=${f(nested.benchmarkEW.ret * 100, 1)}%`);
for (const r of rows.slice(0, 5)) console.log(`  ${keyOf(r).padEnd(40)} n=${r.n} meanR=${f(r.meanR)} R15=${f(r.meanR15)} pf=${f(r.pf)} ddR=${f(r.maxDDR, 1)} nwT=${f(r.nwT)} pairedT=${f(r.pairedT)} score=${f(r.score, 3)} ${r.guard.eligible ? 'ELIGIBLE' : 'x ' + Object.entries(r.guard.pass).filter(([, v]) => !v).map(([k]) => k).join(',')}`);
log(`done; wrote ${join(stateDir, 'validation.json')}`);
