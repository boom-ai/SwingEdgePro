import test from 'node:test'; import assert from 'node:assert/strict'; import { gzipSync } from 'node:zlib';
const { loadSnapshot } = await import('../../web/snapshot.js');
test('snapshot loader: meta check, gzip download, cache reuse, bundled fallback', async () => {
  const body = JSON.stringify({ asOf: 7, stocks: [{ symbol: 'TCI' }] }), gz = gzipSync(body); let big = 0, store = new Map(), online = true;
  globalThis.caches = { open: async () => ({ match: async k => store.get(k)?.clone() ?? null, put: async (k, r) => store.set(k, r) }) };
  globalThis.fetch = async (u) => {
    if (!online && u.startsWith('https://github.com')) throw new TypeError('Failed to fetch');
    if (u.includes('meta.json')) return new Response(JSON.stringify({ asOf: 7 }));
    if (u.endsWith('snapshot.json.gz')) { big++; return new Response(gz); }
    if (u === 'data/snapshot.json') return new Response(JSON.stringify({ stocks: [{ symbol: 'BUNDLED' }] }));
    return new Response('', { status: 404 });
  };
  assert.equal((await loadSnapshot())[0].symbol, 'TCI'); assert.equal(big, 1);
  assert.equal((await loadSnapshot())[0].symbol, 'TCI'); assert.equal(big, 1, 'unchanged snapshot is not downloaded again');
  online = false; assert.equal((await loadSnapshot())[0].symbol, 'TCI', 'offline: cached copy');
  store = new Map(); assert.equal((await loadSnapshot())[0].symbol, 'BUNDLED', 'offline, no cache: APK copy');
});
