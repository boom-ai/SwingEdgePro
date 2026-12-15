import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MStockFeed } from '../feed.js';
test('a frozen request times out instead of hanging forever', async () => {
  const f = new MStockFeed({ apiKey: 'k', accessToken: 't', fetchImpl: () => new Promise(() => {}) });
  f.timeoutMs = 50; f.retryMs = 1;
  await assert.rejects(f.send('https://x'), /network/);
});
