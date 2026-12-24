import test from 'node:test'; import assert from 'node:assert/strict'; import { parseFo, foUrl, cycles, isoDate } from '../../tools/fohist.mjs'; import { spreads, hedge, buyAt, sellAt } from '../../tools/fotest.mjs';
test('both NSE F&O file formats parse to the same rows', () => {
  const o = 'INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,OPEN,HIGH,LOW,CLOSE,SETTLE_PR,CONTRACTS,VAL_INLAKH,OPEN_INT,CHG_IN_OI,TIMESTAMP,\nOPTSTK,TCS,28-Jan-2016,2400,CE,1,1,1,40.5,41,10,250.5,1,1,01-JAN-2016,', n = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal\n2024-07-08,2024-07-08,FO,NSE,STO,1,,TCS,,2016-01-28,2016-01-28,2400.00,CE,x,1,1,1,40.5,1,1,2390,41,1,1,10,25050000';
  const w = { t: 'SO', s: 'TCS', e: '2016-01-28', k: 2400, o: 'CE', c: 40.5, p: 41, v: 25050000 }; assert.deepEqual(parseFo(o, () => true), [w]); assert.deepEqual(parseFo(n, () => true), [w]);
  assert.match(foUrl('2016-01-01'), /2016\/JAN\/fo01JAN2016bhav/); assert.match(foUrl('2024-07-08'), /20240708_F_0000/); assert.equal(isoDate('5-Feb-2020'), '2020-02-05');
});
test('spread and hedge arithmetic', () => {
  const E = '2020-02-27', o = [[E, 9600, 0, 100, 100, 1], [E, 9200, 0, 40, 40, 1], [E, 9500, 0, 80, 80, 1]], day = (f, p) => ({ f: [[E, f]], o: o.map(r => [...r.slice(0, 4), p ?? r[4], 1]) }), C = [{ entry: '2020-01-31', expiry: E, stockExit: '2020-02-24' }];
  const cr = sellAt(100) - buyAt(40); let r = spreads(C, { '2020-01-31': day(10000), [E]: day(9900) }, false)[0].r; assert.ok(Math.abs(r - cr / (400 - cr)) < 1e-9); r = spreads(C, { '2020-01-31': day(10000), [E]: day(8000) }, false)[0].r; assert.ok(r <= -1 && r > -1.02, 'loss capped');
  const h = hedge(['2020-01-31', '2020-02-10', E], [0, 0, 0], C, { '2020-01-31': day(10000), '2020-02-10': day(9500, 300), [E]: day(9000) }, 0.95).eq; const q = 0.7 / 10000; assert.ok(Math.abs(h[2] - (1 - q * buyAt(80) + q * 500 * (1 - 0.00125))) < 1e-9); assert.ok(h[1] > 1);
  assert.deepEqual(cycles(['2020-01-30', '2020-01-31', '2020-02-03', '2020-02-24', '2020-02-25', '2020-02-26', E], new Set(['2020-01-30', E])), [{ entry: '2020-01-31', expiry: E, stockExit: '2020-02-24' }]);
});
