// Downloads NSE's daily F&O files (2016 onwards) for tools/fotest.mjs. Keeps only: Nifty futures and monthly Nifty options every day, and stock call options on monthly entry/exit days.
// Not used by the app, not published. Runs in GitHub Actions; data/fo.json.gz lives in the Actions cache.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'; import { gzipSync, gunzipSync, inflateRawSync } from 'node:zlib'; import { pathToFileURL } from 'node:url';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], B = 'https://nsearchives.nseindia.com';
export const isoDate = s => { if (/^\d{4}-\d\d-\d\d$/.test(s)) return s; const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s); return m ? `${m[3]}-${String(MON.indexOf(m[2].toUpperCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
export const foUrl = d => { const [y, m, q] = d.split('-'); return d >= '2024-07-08' ? `${B}/content/fo/BhavCopy_NSE_FO_0_0_0_${y}${m}${q}_F_0000.csv.zip` : `${B}/content/historical/DERIVATIVES/${y}/${MON[m - 1]}/fo${q}${MON[m - 1]}${y}bhav.csv.zip`; };
// Both file formats -> rows {t: 'IF'|'IO'|'SF'|'SO', s, e, k, o: 'CE'|'PE', c: close, p: settlement, v: turnover in rupees}
export function parseFo(txt, want) {
  const L = txt.split(/\r?\n/), h = L[0].split(',').map(x => x.trim()), ix = n => h.indexOf(n), nu = ix('TckrSymb') >= 0, T = nu ? { IDF: 'IF', IDO: 'IO', STF: 'SF', STO: 'SO' } : { FUTIDX: 'IF', OPTIDX: 'IO', FUTSTK: 'SF', OPTSTK: 'SO' };
  const I = (nu ? ['FinInstrmTp', 'TckrSymb', 'XpryDt', 'StrkPric', 'OptnTp', 'ClsPric', 'SttlmPric', 'TtlTrfVal'] : ['INSTRUMENT', 'SYMBOL', 'EXPIRY_DT', 'STRIKE_PR', 'OPTION_TYP', 'CLOSE', 'SETTLE_PR', 'VAL_INLAKH']).map(ix), out = [];
  for (let i = 1; i < L.length; i++) { const c = L[i].split(','), t = T[c[I[0]]?.trim()], s = c[I[1]]?.trim(); if (!t || !want(t, s)) continue; out.push({ t, s, e: isoDate(c[I[2]].trim()), k: +c[I[3]] || 0, o: (c[I[4]] || '').trim(), c: +c[I[5]], p: +c[I[6]], v: +c[I[7]] * (nu ? 1 : 1e5) }); }
  return out;
}
export const unzip1 = b => { const n = b.readUInt16LE(26), x = b.readUInt16LE(28), m = b.readUInt16LE(8), c = b.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])), size = b.readUInt32LE(c + 20), d = b.subarray(30 + n + x, 30 + n + x + size); return (m === 8 ? inflateRawSync(d) : d).toString('utf8'); };
// Monthly cycle: enter at the close of the first session after a monthly expiry; stock options are sold 3 sessions before the next one (stock options settle by delivery).
export function cycles(days, exps) { const E = [...exps].sort(), out = []; for (let i = 0; i + 1 < E.length; i++) { const a = days.find(d => d > E[i]), last = days.filter(d => d <= E[i + 1]); const x = last.at(-1), q = last.at(-4); if (a && x && q > a && x === E[i + 1]) out.push({ entry: a, expiry: E[i + 1], stockExit: q }); } return out; }
const get = async u => { for (let i = 0; i < 4; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, signal: AbortSignal.timeout(40000) }); if (r.ok) return Buffer.from(await r.arrayBuffer()); if (r.status === 404) return null; } catch { /* retry */ } await new Promise(s => setTimeout(s, 1000 * (i + 1))); } throw new Error('failed ' + u); };
async function main() {
  const P = 'data/fo.json.gz', fo = existsSync(P) ? JSON.parse(gunzipSync(readFileSync(P))) : { nifty: {}, stock: {}, none: [] }, none = new Set(fo.none), days = new Set(), save = () => writeFileSync(P, gzipSync(JSON.stringify({ ...fo, none: [...none] }), { level: 4 }));
  for (const f of ['data/long.json.gz', 'data/history.json.gz']) if (existsSync(f)) for (const d of Object.keys(JSON.parse(gunzipSync(readFileSync(f))).days)) if (d >= '2016-01-01') days.add(d);
  const D = [...days].sort(); let fail = 0; const run = async (todo, fn) => { for (let i = 0; i < todo.length; i += 5) { await Promise.all(todo.slice(i, i + 5).map(async d => { try { const z = await get(foUrl(d)); if (!z) none.add(d); else fn(d, unzip1(z)); } catch (e) { if (++fail < 5) console.log(d, e.message); } })); if (i % 500 === 0) { console.log(new Date().toISOString().slice(11, 19), i, '/', todo.length); if (i) save(); } } };
  await run(D.filter(d => !fo.nifty[d] && !none.has(d)), (d, t) => { const R = parseFo(t, (k, s) => s === 'NIFTY' && (k === 'IF' || k === 'IO')), F = R.filter(r => r.t === 'IF').sort((a, b) => (a.e < b.e ? -1 : 1)); if (!F.length) return; const sp = F[0].p, m = new Set(F.slice(0, 2).map(r => r.e));
    fo.nifty[d] = { f: F.map(r => [r.e, r.p]), o: R.filter(r => r.t === 'IO' && m.has(r.e) && r.k % 100 === 0 && r.k > sp * 0.8 && r.k < sp * 1.15).map(r => [r.e, r.k, r.o === 'CE' ? 1 : 0, r.c, r.p, r.v > 0 ? 1 : 0]) }; });
  const N = Object.keys(fo.nifty).sort(), exps = new Set(N.map(d => fo.nifty[d].f[0][0])), C = cycles(N, exps), need = [...new Set(C.flatMap(c => [c.entry, c.stockExit]))], front = new Map(C.flatMap(c => [[c.entry, c.expiry], [c.stockExit, c.expiry]]));
  await run(need.filter(d => !fo.stock[d]), (d, t) => { fo.stock[d] = parseFo(t, k => k === 'SO').filter(r => r.o === 'CE' && r.e === front.get(d)).map(r => [r.s, r.k, r.c, r.p, Math.round(r.v)]); });
  save(); console.log('nifty days', N.length, N[0], N.at(-1), 'cycles', C.length, 'stock days', Object.keys(fo.stock).length, 'missing', none.size, 'failed', fail); if (N.length < 2000 || C.length < 90) throw new Error('not enough data');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
