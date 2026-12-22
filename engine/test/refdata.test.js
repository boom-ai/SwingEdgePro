import test from 'node:test'; import assert from 'node:assert/strict'; import { csvRows, restatedCloses } from '../../tools/refdata.mjs';
test('refdata: quoted CSV cells and NSE-restated previous closes', () => {
  assert.deepEqual(csvRows('A, B\n"x, y",2')[0], { A: 'x, y', B: '2' });
  assert.deepEqual(restatedCloses('SYMBOL, SERIES, PREV_CLOSE\nTECHM, EQ, 750\nTCS, EQ, 3000\nZZ, SM, 1', new Map([['TECHM', 1500], ['TCS', 3000], ['ZZ', 9]])), [['TECHM', 750, 1500]]);
});
