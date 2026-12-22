// Official NSE reference data the price files lack: previous closes NSE restated for corporate actions, the corporate-action list, symbol renames, ETF list, index closes (Nifty, India VIX).
// Incremental: data/ref.json.gz keeps earlier fetches. Every source is optional; a failed one is reported, never fatal.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'; import { gzipSync, gunzipSync } from 'node:zlib'; import { pathToFileURL } from 'node:url';
const UA = { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, B = 'https://nsearchives.nseindia.com';
const KEEP_INDEX = ['Nifty 50', 'Nifty 500', 'India VIX', 'Nifty Midcap 150', 'Nifty Smallcap 250'];
const cells = l => { const o = []; let s = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(s.trim()); s = ''; } else s += ch; } o.push(s.trim()); return o; };
export const csvRows = txt => { const L = txt.trim().split(/\r?\n/).map(cells), h = L[0].map(x => x.toUpperCase()); return L.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? '']))); };
export function restatedCloses(csv, last) { const out = []; for (const r of csvRows(csv)) { if (!['EQ', 'BE'].includes(r.SERIES)) continue; const pc = +r.PREV_CLOSE, lc = last.get(r.SYMBOL); if (pc > 0 && lc > 0 && Math.abs(pc / lc - 1) > 0.005) out.push([r.SYMBOL, pc, lc]); } return out; }
const get = async u => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); if (r.ok) return await r.text(); if (r.status === 404) return null; } catch { /* retry */ } await new Promise(s => setTimeout(s, 800 * (i + 1))); } throw new Error('failed ' + u); };
async function main() {
  const store = JSON.parse(gunzipSync(readFileSync('data/history.json.gz'))), P = 'data/ref.json.gz', ref = existsSync(P) ? JSON.parse(gunzipSync(readFileSync(P))) : { v: 1, prev: {}, index: {}, renames: [], etf: [], ca: [] }, rep = { at: new Date().toISOString() };
  const days = Object.keys(store.days).sort(), last = new Map(), lastOf = {}; for (const d of days) { if (!ref.prev[d]) lastOf[d] = new Map(last); for (const r of store.days[d]) last.set(r[0], r[4]); }
  const dmy = d => d.split('-').reverse().join('');
  const jobs = { prev: async d => { const t = await get(`${B}/products/content/sec_bhavdata_full_${dmy(d)}.csv`); if (t) ref.prev[d] = restatedCloses(t, lastOf[d]); },
    index: async d => { const t = await get(`${B}/content/indices/ind_close_all_${dmy(d)}.csv`); if (!t) return; const o = {}; for (const r of csvRows(t)) { const k = KEEP_INDEX.find(x => x.toLowerCase() === (r['INDEX NAME'] ?? '').toLowerCase()); if (k) o[k] = [+r['OPEN INDEX VALUE'], +r['HIGH INDEX VALUE'], +r['LOW INDEX VALUE'], +r['CLOSING INDEX VALUE']]; } ref.index[d] = o; } };
  for (const [name, fn] of Object.entries(jobs)) { const todo = days.filter(d => !ref[name][d]); let nf = 0; for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(d => fn(d).catch(() => nf++))); rep[name] = { asked: todo.length, failed: nf, have: Object.keys(ref[name]).length }; console.log(name, JSON.stringify(rep[name])); }
  try { const t = await get(`${B}/content/equities/symbolchange.csv`); ref.renames = t.trim().split(/\r?\n/).map(cells).filter(c => c.length >= 4).map(c => c.slice(-3)); rep.renames = ref.renames.length; } catch (e) { rep.renames = String(e.message); }
  try { const t = await get(`${B}/content/equities/eq_etfseclist.csv`); ref.etf = csvRows(t).map(r => r.SYMBOL).filter(Boolean); rep.etf = ref.etf.length; } catch (e) { rep.etf = String(e.message); }
  try { const all = []; for (let y = +days[0].slice(0, 4); y <= +days.at(-1).slice(0, 4); y++) { const r = await fetch(`https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date=01-01-${y}&to_date=31-12-${y}`, { headers: { ...UA, Referer: 'https://www.nseindia.com/' }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status); for (const x of await r.json()) if (/split|sub-?division|bonus|consolidation|demerger|scheme|arrangement|rights/i.test(x.subject)) all.push([x.symbol, x.exDate, x.subject]); }
    if (all.length) ref.ca = all; rep.ca = all.length; } catch (e) { rep.ca = String(e.message); }
  writeFileSync(P, gzipSync(JSON.stringify(ref))); mkdirSync('state', { recursive: true }); writeFileSync('data/ref_report.json', JSON.stringify(rep)); console.log('ref', JSON.stringify(rep));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
