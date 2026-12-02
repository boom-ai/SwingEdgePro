import { mountUI } from './ui.js';
import { createEngine } from '../engine/index.js';
import { openSettings, getCreds } from './settings.js';
import { notify, alertFor, notifyOn, setNotify, ensurePermission } from './notify.js';

const q = location.search;
const root = document.getElementById('app');
const bell = { get: notifyOn, toggle: async () => { const on = !notifyOn(); setNotify(on); if (on) await ensurePermission(); } };
const run = (engine) => { engine.onEvent?.((e) => notify(...alertFor(e))); if (notifyOn()) ensurePermission(); mountUI(root, engine, { onConnect: openSettings, bell }); engine.start(); if (q.includes('settings')) openSettings(); };
const REMOTE = 'https://github.com/boom-ai/swingedgepro/releases/download/data/'; // nightly data; bundled data/ is the offline fallback
const creds = getCreds;

if (q.includes('mock')) {
  import('./demo-engine.js').then((m) => run(m.createDemoEngine()));
} else {
  run(createEngine({ mode: q.includes('demo') ? 'demo' : 'live', creds: creds() || undefined, dataBases: [REMOTE, 'data/'] }));
}
