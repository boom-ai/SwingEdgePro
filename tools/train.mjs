// Pretrains the SWING brain from bundled history so the app starts with weights that already survived walk-forward replay.
import { readFileSync, writeFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { Brain, PRIORS } from '../engine/learner.js'; import { FACTOR_NAMES } from '../engine/factors.js'; import { bootstrapSwing } from '../engine/bootstrap.js'; import { storeToStocks } from './lib.mjs';
const stocks = storeToStocks(JSON.parse(gunzipSync(readFileSync('data/history.json.gz')))), brain = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING });
const r = bootstrapSwing(brain, stocks, { maxSamples: +process.env.MAX_SAMPLES || 40000 });
writeFileSync('data/brain.json', JSON.stringify({ SWING: brain.toJSON(), trainedOn: { symbols: stocks.length, ...r, at: new Date().toISOString() } }));
console.log('pretrained', JSON.stringify(r), 'promotions:', brain.events.filter(e => e.e === 'promote').length);
