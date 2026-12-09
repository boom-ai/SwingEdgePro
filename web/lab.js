// "Strategy lab": downloads ~1 year of real 15-minute history from mStock with the saved login, then replays the intraday strategy.
// Runs on the phone (no GitHub secrets). Resumable: finished symbols are cached, so reopening continues where it stopped.
import { MStockFeed, equityTokens } from '../engine/feed.js'; import { runLab } from '../engine/intradaylab.js'; import { loadSnapshot } from './snapshot.js';
const CACHE = 'sep-lab', KEY = s => `https://swingedge.local/lab/${s}`, DAYS = 365, WINDOW = 30, N = 100;
export async function runIntradayLab({ creds, onProgress = () => {} }) {
  if (!creds?.accessToken) throw new Error('Connect mStock first (auto-login or today\'s token).');
  const feed = new MStockFeed(creds), cache = await caches.open(CACHE);
  let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } // keep the screen on while downloading
  onProgress('Loading market data…'); const uni = await loadSnapshot();
  const liquid = uni.filter(s => s.daily.length >= 120).map(s => ({ s, t: s.daily.slice(-20).reduce((a, b) => a + b.c * b.v, 0) / 20 })).sort((a, b) => b.t - a.t).slice(0, N).map(x => x.s);
  onProgress('Getting instrument list from mStock…'); const tokens = equityTokens(await feed.scriptMaster());
  const bars15 = new Map(), now = Date.now(); let done = 0, reqs = 0;
  for (const s of liquid) {
    const hit = await cache.match(KEY(s.symbol)); if (hit) { bars15.set(s.symbol, await hit.json()); done++; continue; }
    const tok = tokens.get(s.symbol); if (!tok) { done++; continue; }
    const all = [];
    for (let back = 0; back < DAYS; back += WINDOW) {
      const to = now - back * 864e5, from = to - WINDOW * 864e5;
      try { all.push(...(await feed.historical('NSE', tok, '15minute', from, to))); } catch (e) { if (/40[13]/.test(e.message)) throw e; } // skip a failed window, stop on auth errors
      reqs++; onProgress(`Downloading ${s.symbol} (${done + 1}/${liquid.length}) · about ${Math.ceil(((liquid.length - done) * Math.ceil(DAYS / WINDOW) * 1.15) / 60)} min left`);
    }
    const uniq = [...new Map(all.map(b => [b.t, b])).values()].sort((a, b) => a.t - b.t);
    if (uniq.length) { await cache.put(KEY(s.symbol), new Response(JSON.stringify(uniq))); bars15.set(s.symbol, uniq); }
    done++;
  }
  if (bars15.size < 20) throw new Error(`Only ${bars15.size} stocks returned intraday history. mStock may not provide that much history.`);
  onProgress('Testing strategies…'); await new Promise(r => setTimeout(r, 50));
  const daily = new Map(liquid.map(s => [s.symbol, s.daily])), stocks = liquid.filter(s => bars15.has(s.symbol)).map(s => ({ symbol: s.symbol, name: s.symbol, sector: s.sector, turnover: s.daily.slice(-20).reduce((a, b) => a + b.c * b.v, 0) / 20 }));
  const res = runLab({ stocks, daily, bars15 }); res.at = Date.now(); res.requests = reqs; try { await lock?.release(); } catch {}
  try { localStorage.setItem('sep.labResult', JSON.stringify(res)); } catch {}
  return res;
}
export async function clearLabCache() { try { await caches.delete(CACHE); } catch {} }
