// One-off probe (runs in GitHub Actions with repo secrets): how far back does mStock's historical candle API go, per interval,
// for an equity, an index-heavy stock and a current F&O future? Writes only findings (never credentials/tokens) to state/mstock_probe.json.
import { writeFileSync, mkdirSync } from 'node:fs';
import { loginWithTotp } from '../engine/auth.js'; import { totp } from '../engine/totp.js';
const E = process.env, need = ['MSTOCK_CLIENT_ID', 'MSTOCK_PASSWORD', 'MSTOCK_API_KEY', 'MSTOCK_TOTP_SECRET'].filter(k => !E[k]);
if (need.length) { console.log('mstock probe skipped: missing secrets ' + need.join(', ')); process.exit(0); }
const BASE = 'https://api.mstock.trade/openapi/typea', sleep = ms => new Promise(r => setTimeout(r, ms)), out = { at: new Date().toISOString(), steps: [] };
const log = (k, v) => { out.steps.push({ k, v }); console.log(k, typeof v === 'string' ? v : JSON.stringify(v).slice(0, 300)); };
let token; try { token = await loginWithTotp({ clientId: E.MSTOCK_CLIENT_ID, password: E.MSTOCK_PASSWORD, apiKey: E.MSTOCK_API_KEY, totp: await totp(E.MSTOCK_TOTP_SECRET) }); log('login', 'ok'); }
catch (e) { log('login', 'failed: ' + e.message); finish(); process.exit(0); }
let auth = 0; const H = () => ({ 'X-Mirae-Version': '1', Authorization: auth ? `token ${token}` : `token ${E.MSTOCK_API_KEY}:${token}` });
async function get(url, text) { for (let a = 0; a < 2; a++) { await sleep(1100); const r = await fetch(url, { headers: H() }); if ((r.status === 401 || r.status === 403) && a === 0) { auth = 1 - auth; continue; } return { status: r.status, body: text ? await r.text() : await r.json().catch(() => null) }; } }
// Scrip master: find instrument tokens.
const sm = await get(`${BASE}/instruments/scriptmaster`, true); const lines = (sm.body || '').split(/\r?\n/), head = (lines[0] || '').split(',').map(s => s.trim().replace(/"/g, '').toLowerCase());
log('scriptmaster', { status: sm.status, rows: lines.length, header: head });
const ix = k => head.indexOf(k), rows = lines.slice(1).map(l => l.split(',').map(s => s.trim().replace(/^"|"$/g, '')));
const find = (pred) => rows.find(pred);
const tokCol = ['instrument_token', 'token', 'exchange_token'].map(ix).find(i => i >= 0), tsCol = ix('tradingsymbol'), exCol = ix('exchange'), typeCol = ix('instrument_type'), nameCol = ix('name'), expCol = ix('expiry');
const pickEq = sym => find(r => (r[exCol] || '').toUpperCase() === 'NSE' && [sym, sym + '-EQ'].includes((r[tsCol] || '').toUpperCase()));
const fut = rows.filter(r => (r[exCol] || '').toUpperCase() === 'NFO' && (r[nameCol] || '').toUpperCase() === 'NIFTY' && /FUT/i.test(r[typeCol] || r[tsCol] || '')).sort((a, b) => Date.parse(a[expCol]) - Date.parse(b[expCol]))[0];
const targets = [['NSE', pickEq('RELIANCE')], ['NSE', pickEq('TCI')], ['NFO', fut]].filter(([, r]) => r).map(([ex, r]) => ({ ex, ts: r[tsCol], token: r[tokCol] }));
log('instruments', targets);
const fmt = d => d.toISOString().slice(0, 10);
// For each interval, test 30-day windows reaching back in time; record which windows return candles and the earliest timestamp seen.
const backs = [7, 60, 180, 365, 540, 730, 1095, 1460, 1825];
for (const t of targets) for (const iv of ['5minute', '15minute', 'day']) {
  const res = [];
  for (const b of backs) {
    const to = new Date(Date.now() - b * 864e5), from = new Date(to.getTime() - (iv === 'day' ? 120 : iv === '15minute' ? 30 : 10) * 864e5);
    const r = await get(`${BASE}/instruments/historical/${t.ex}/${t.token}/${iv}?from=${fmt(from)}+09:15:00&to=${fmt(to)}+15:30:00`);
    const c = r.body?.data?.candles ?? []; res.push({ daysBack: b, status: r.status, candles: c.length, first: c[0]?.[0] ?? null, msg: c.length ? undefined : (r.body?.message ?? null) });
    if (t.ex === 'NFO' && b >= 180) break; // a current future only exists for ~3 months
  }
  log(`history ${t.ex}:${t.ts} ${iv}`, res);
}
finish();
function finish() { mkdirSync('state', { recursive: true }); writeFileSync('state/mstock_probe.json', JSON.stringify(out, null, 1)); }
