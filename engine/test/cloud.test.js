import test from 'node:test'; import assert from 'node:assert/strict';
const mkLS = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
globalThis.localStorage = mkLS(); globalThis.document = { addEventListener() {}, hidden: false };
const { upload, restoreIfFresh } = await import('../../web/cloud.js');
const res = (status, body, text) => ({ status, ok: status >= 200 && status < 300, json: async () => body, text: async () => text ?? JSON.stringify(body) });
test('cloud sync: upload without credentials, skip unchanged, clear token error; fresh install restores from the repo', async () => {
  let repo = null, puts = 0;
  globalThis.fetch = async (url, o = {}) => {
    if (url.startsWith('https://api.github.com')) {
      if (o.headers?.Authorization !== 'Bearer good-token-1234567890') return res(401, { message: 'Bad credentials' });
      if (o.method === 'PUT') { puts++; const b = JSON.parse(o.body); assert.match(b.message, /\[skip ci\]/); repo = Buffer.from(b.content, 'base64').toString('utf8'); return res(200, {}); }
      return repo ? res(200, { sha: 'abc' }) : res(404, {});
    }
    if (url.startsWith('https://raw.githubusercontent.com')) return repo ? res(200, null, repo) : res(404, {});
    return res(404, {});
  };
  localStorage.setItem('sep.brain.INTRADAY', JSON.stringify({ champion: { n: 42 } })); localStorage.setItem('sep.brain.FNO_CE', JSON.stringify({ champion: { n: 7 } }));
  localStorage.setItem('sep.history', JSON.stringify([{ id: 'x1', exitedAt: 1 }])); localStorage.setItem('sep.creds', JSON.stringify({ apiKey: 'MSTOCKKEY', accessToken: 'MSTOCKTOKEN' }));
  await assert.rejects(upload({ token: 'bad-token-xxxxxxxxxxxxxxxx' }), /rejected the token/);
  assert.equal((await upload({ token: 'good-token-1234567890' })).ok, true); assert.equal(puts, 1);
  assert.ok(!repo.includes('MSTOCKKEY') && !repo.includes('MSTOCKTOKEN') && !repo.includes('good-token'));
  assert.equal((await upload({ token: 'good-token-1234567890' })).skipped, true); assert.equal(puts, 1, 'unchanged data is not re-uploaded');
  globalThis.localStorage = mkLS(); // brand-new install
  const s = await restoreIfFresh(); assert.match(s, /intraday model 42 trades/);
  assert.equal(JSON.parse(localStorage.getItem('sep.brain.FNO_CE')).champion.n, 7); assert.equal(JSON.parse(localStorage.getItem('sep.history'))[0].id, 'x1');
  assert.equal(await restoreIfFresh(), null, 'never overwrites a phone that already has data');
});
