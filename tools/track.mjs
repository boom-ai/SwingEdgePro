// Nightly server-side learning: resolve yesterday's swing picks from real daily OHLC, teach the brain (with costs), gate/rollback, issue tomorrow's picks.
// Needs only the history store (no live feed, no credentials). State is small JSON committed under state/.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { Brain, PRIORS } from '../engine/learner.js'; import { FACTOR_NAMES } from '../engine/factors.js'; import { bootstrapSwing } from '../engine/bootstrap.js';
import { buildCandidates, marketBreadth } from '../engine/candidates.js'; import { select, regime } from '../engine/selector.js'; import { resolveEntry } from '../engine/ledger.js'; import { storeToStocks, loadRef } from './lib.mjs'; import { DEFAULT_STRATEGY } from '../engine/strategies.js';
const J = p => JSON.parse(readFileSync(p, 'utf8')), strategy = existsSync('state/strategy.json') ? JSON.parse(readFileSync('state/strategy.json', 'utf8')).active : DEFAULT_STRATEGY, iso = t => new Date(t).toISOString().slice(0, 10);
const stocks = storeToStocks(JSON.parse(gunzipSync(readFileSync('data/history.json.gz'))), { ref: loadRef() }); const by = new Map(stocks.map(s => [s.symbol, s]));
mkdirSync('state', { recursive: true }); mkdirSync('data', { recursive: true });
let saved = existsSync('state/brain.json') ? J('state/brain.json') : null, trained = saved?.trainedOn ?? null;
const brain = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: saved?.SWING });
if (!saved) { const r = bootstrapSwing(brain, stocks, { maxSamples: +process.env.MAX_SAMPLES || 40000 }); trained = { symbols: stocks.length, ...r, at: new Date().toISOString() }; console.log('pretrained on history', JSON.stringify(r)); }
const ledger = existsSync('state/ledger.json') ? J('state/ledger.json') : { open: [], done: [] };
const still = []; let learned = 0;
for (const e of ledger.open) {
  const r = resolveEntry(by.get(e.symbol)?.daily ?? [], e, e.hold ?? 6); if (r.status === 'OPEN') { still.push(e); continue; }
  ledger.done.push({ ...e, ...r, x: undefined }); if (r.status !== 'NOFILL') { brain.observe(e.x, r.R); learned++; }
}
ledger.open = still;
const promo = brain.tryPromote(), rolled = brain.maybeRollback();
const mkt = marketBreadth(stocks), day = iso(Math.max(...stocks.map(s => s.daily.at(-1).t)));
const fresh = []; // swing picks now come from tools/swingplan.mjs (strict validator); this tracker only resolves its older entries and trains the learner
for (const p of fresh) { if (ledger.open.length >= 5) break; if (ledger.open.some(o => o.symbol === p.symbol)) continue; ledger.open.push({ id: `${day}:${p.symbol}`, symbol: p.symbol, buy: p.buy, target: p.target, stop: p.stop, x: p.x, hold: p.hold, rule: `${strategy.rule}|${strategy.levels}`, day, status: 'OPEN' }); }
ledger.done = ledger.done.slice(-500);
const rs = ledger.done.filter(d => d.R != null).slice(-60).map(d => d.R), mean = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
writeFileSync('state/ledger.json', JSON.stringify(ledger)); const out = { SWING: brain.toJSON(), trainedOn: trained, savedAt: Date.now(), strategy: { rule: strategy.rule, levels: strategy.levels, gate: strategy.gate } };
writeFileSync('state/brain.json', JSON.stringify(out)); writeFileSync('data/brain.json', JSON.stringify(out));
console.log(`day ${day} | breadth ${mkt.breadth.toFixed(2)} | learned ${learned} | promoted ${!!promo.promoted} rolledBack ${rolled} | open ${ledger.open.length} | last-${rs.length} meanR ${mean.toFixed(3)}`);
