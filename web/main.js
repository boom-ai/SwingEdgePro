import { mountUI } from './ui.js';
import { createEngine } from '../engine/index.js';

const q = location.search;
const root = document.getElementById('app');
const run = (engine) => { mountUI(root, engine); engine.start(); };
const KEY = 'sep.creds';
const REMOTE = 'https://github.com/boom-ai/swingedgepro/releases/download/data/'; // nightly data; bundled data/ is the offline fallback
const creds = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };

// Hidden setup: triple-tap the status dot to enter broker API key + today's access token.
let taps = [];
document.addEventListener('click', (e) => {
  if (!e.target.closest || !e.target.closest('.dot')) return;
  const now = Date.now(); taps = taps.filter((t) => now - t < 1500).concat(now);
  if (taps.length < 3) return; taps = [];
  const apiKey = prompt('API key', creds()?.apiKey || ''); if (apiKey == null) return;
  const accessToken = prompt('Access token (renew daily)'); if (accessToken == null) return;
  localStorage.setItem(KEY, JSON.stringify({ apiKey: apiKey.trim(), accessToken: accessToken.trim() })); location.reload();
});

if (q.includes('mock')) {
  import('./demo-engine.js').then((m) => run(m.createDemoEngine()));
} else {
  run(createEngine({ mode: q.includes('demo') ? 'demo' : 'live', creds: creds() || undefined, dataBases: [REMOTE, 'data/'] }));
}
