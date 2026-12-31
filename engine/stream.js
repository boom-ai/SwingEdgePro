// mStock live price stream (Type A WebSocket). Message format taken from mStock's own published client libraries (mStock-TradingApi-A 0.1.9 and nodetradingapi-typea 1.0.1):
// connect wss://ws.mstock.trade?API_KEY=..&ACCESS_TOKEN=.., send "LOGIN:<token>", then {"a":"subscribe","v":[tokens]} and {"a":"mode","v":["full",[tokens]]} (the mode all of their examples use; it also sends an update when only the order book moves, so the price is confirmed more often).
// Binary frames, big-endian: uint16 packet count, then per packet uint16 length + data; in every layout bytes 0-4 are the instrument token and 4-8 the last price in paise.
// Full packets (184 or 200 bytes) also carry the order book from byte 64: five buy then five sell offers of 12 bytes (quantity, price, orders). The best of each side is returned as [bid, ask].
export function parseTicks(buf) {
  const v = new DataView(buf), out = []; if (v.byteLength < 4) return out; let o = 2;
  for (let n = v.getUint16(0, false); n > 0 && o + 2 <= v.byteLength; n--) { const len = v.getUint16(o, false); o += 2; if (len >= 8 && o + 8 <= v.byteLength) { const T = [v.getUint32(o, false), v.getUint32(o + 4, false) / 100]; if ((len === 184 || len === 200) && o + len <= v.byteLength) { const bid = v.getUint32(o + 68, false) / 100, ask = v.getUint32(o + 128, false) / 100; if (ask > 0 && (bid === 0 || ask >= bid)) T.push([bid, ask]); /* bid 0: sellers but no buyers */ } out.push(T); } o += len; }
  return out;
}
export class PriceStream {
  constructor({ apiKey, accessToken, onTick, WS = globalThis.WebSocket, url = 'wss://ws.mstock.trade', silentMs = 20000 }) { Object.assign(this, { apiKey, accessToken, onTick, WS, url, silentMs }); this.want = new Map(); this.sent = new Set(); this.ws = null; this.fails = 0; this.lastMsg = 0; this.lastTick = 0; this.retryAt = 0; }
  // want: Map token -> symbol. Call regularly: opens, re-subscribes, and replaces a connection that has gone quiet.
  sync(want, now = Date.now()) {
    this.want = want; if (!want.size) return this.close();
    if (this.ws && this.open && now - Math.max(this.lastMsg, this.openedAt) > this.silentMs) this.drop(now); // connected but nothing arriving
    if (this.ws && !this.open && now - this.startedAt > 15000) this.drop(now);
    if (!this.ws) { if (now >= this.retryAt) this.connect(now); return; }
    if (this.open) this.subscribe();
  }
  connect(now) {
    let ws; try { ws = new this.WS(`${this.url}?API_KEY=${encodeURIComponent(this.apiKey)}&ACCESS_TOKEN=${encodeURIComponent(this.accessToken)}`); } catch { return this.failed(now); }
    this.ws = ws; this.open = false; this.startedAt = now; this.sent = new Set(); ws.binaryType = 'arraybuffer';
    ws.onopen = () => { if (this.ws !== ws) return; this.open = true; this.openedAt = Date.now(); try { ws.send('LOGIN:' + this.accessToken); } catch { /* closes */ } this.subscribe(); };
    ws.onmessage = (e) => { if (this.ws !== ws) return; if (typeof e.data === 'string') return; this.lastMsg = Date.now(); let T = []; try { T = parseTicks(e.data); } catch { return; } for (const [tok, px, ob] of T) { const s = this.want.get(tok); if (s && px > 0) { this.lastTick = this.lastMsg; this.fails = 0; this.onTick(s, px, this.lastMsg, ob); } } };
    ws.onclose = ws.onerror = () => { if (this.ws === ws) this.drop(Date.now()); };
  }
  subscribe() { const add = [...this.want.keys()].filter(t => !this.sent.has(t)), del = [...this.sent].filter(t => !this.want.has(t)); try { if (del.length) this.ws.send(JSON.stringify({ a: 'unsubscribe', v: del })); if (add.length) { this.ws.send(JSON.stringify({ a: 'subscribe', v: add })); this.ws.send(JSON.stringify({ a: 'mode', v: ['full', add] })); } } catch { return; } this.sent = new Set(this.want.keys()); }
  failed(now) { this.fails++; this.retryAt = now + Math.min(60000, 1000 * 2 ** Math.min(6, this.fails)); }
  drop(now) { const w = this.ws; this.ws = null; this.open = false; this.failed(now); try { w?.close(); } catch { /* already closed */ } }
  close() { const w = this.ws; this.ws = null; this.open = false; try { w?.close(); } catch { /* already closed */ } }
  live(now = Date.now()) { return !!this.open && now - this.lastTick < 10000; }
}
