import { mountUI } from './ui.js';
import { createEngine } from '../engine/index.js';
import { openSettings, getCreds } from './settings.js';

const q = location.search;
const root = document.getElementById('app');
const run = (engine) => { mountUI(root, engine, { onConnect: openSettings }); engine.start(); if (q.includes('settings')) openSettings(); };
const REMOTE = 'https://github.com/boom-ai/swingedgepro/releases/download/data/'; // nightly data; bundled data/ is the offline fallback
const creds = getCreds;

if (q.includes('mock')) {
  import('./demo-engine.js').then((m) => run(m.createDemoEngine()));
} else {
  run(createEngine({ mode: q.includes('demo') ? 'demo' : 'live', creds: creds() || undefined, dataBases: [REMOTE, 'data/'] }));
}
