import { mountUI } from './ui.js';
import { createEngine } from '../engine/index.js';

const q = location.search;
const root = document.getElementById('app');
const run = (engine) => { mountUI(root, engine); engine.start(); };

if (q.includes('mock')) {
  import('./demo-engine.js').then((m) => run(m.createDemoEngine()));
} else {
  run(createEngine({ mode: q.includes('demo') ? 'demo' : 'live' }));
}
