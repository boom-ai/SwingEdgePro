import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MStockFeed } from '../feed.js';
test('a frozen request times out instead of hanging forever', async () => {
  const f = new MStockFeed({ apiKey: 'k', accessToken: 't', fetchImpl: () => new Promise(() => {}) });
  f.timeoutMs = 50; f.retryMs = 1;
  await assert.rejects(f.send('https://x'), /network/);
});
import { exchangeTokens } from '../feed.js';
test('NFO tokens map from the scrip master', () => {
  const m = exchangeTokens('instrument_token,tradingsymbol,exchange\n111,BANKINDIA25DEC177.5CE,NFO\n222,RELIANCE,NSE', 'NFO');
  assert.equal(m.get('BANKINDIA25DEC177.5CE'), '111'); assert.equal(m.has('RELIANCE'), false);
});
