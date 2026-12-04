import test from 'node:test'; import assert from 'node:assert/strict';
const mkLS = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
globalThis.localStorage = mkLS();
const { snapshot, restoreBackup } = await import('../../web/backup.js');
test('backup keeps intraday + swing learning and history; never exports credentials; restore merges history', () => {
  const brainI = { champion: { w: [0.4, 0.2], b: -0.1, n: 57 }, challenger: { w: [0.5, 0.1], b: 0, n: 57 }, log: [], history: [] };
  localStorage.setItem('sep.brain.INTRADAY', JSON.stringify(brainI)); localStorage.setItem('sep.brain.SWING', JSON.stringify({ champion: { n: 9 } }));
  localStorage.setItem('sep.history', JSON.stringify([{ id: 'a', exitedAt: 1 }, { id: 'b', exitedAt: 2 }])); localStorage.setItem('sep.amt', '15000');
  localStorage.setItem('sep.creds', JSON.stringify({ apiKey: 'SECRET', accessToken: 'TOKEN' })); localStorage.setItem('sep.feedError', '{}');
  const b = JSON.stringify(snapshot()); assert.ok(!b.includes('SECRET') && !b.includes('TOKEN'));
  globalThis.localStorage = mkLS(); localStorage.setItem('sep.history', JSON.stringify([{ id: 'b', exitedAt: 2 }, { id: 'c', exitedAt: 3 }])); // new phone with a little history already
  const s = restoreBackup(b); assert.match(s, /intraday model 57 trades/);
  assert.deepEqual(JSON.parse(localStorage.getItem('sep.brain.INTRADAY')), brainI); assert.equal(localStorage.getItem('sep.amt'), '15000');
  assert.deepEqual(JSON.parse(localStorage.getItem('sep.history')).map(x => x.id), ['a', 'b', 'c']); assert.equal(localStorage.getItem('sep.creds'), null);
  assert.throws(() => restoreBackup('{"app":"other"}'), /not a SwingEdge Pro backup/); assert.throws(() => restoreBackup('garbage'), /not a SwingEdge Pro backup/);
});
