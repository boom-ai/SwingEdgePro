// One consistent price book: every ltp shown comes from the same snapshot instant, and staleness is never silent.
export class Book {
  constructor() { this.m = new Map(); this.newest = 0; }
  set(sym, ltp, ts = Date.now()) { if (!(ltp > 0)) return; const o = this.m.get(sym); if (o && ts < o.ts) return; this.m.set(sym, { ltp, ts }); this.newest = Math.max(this.newest, ts); }
  ltp(sym) { return this.m.get(sym)?.ltp ?? null; }
  status(now, delayed = false) { if (!this.newest) return 'OFFLINE'; const age = now - this.newest; return age <= 15e3 && !delayed ? 'LIVE' : age <= 180e3 ? 'DELAYED' : 'OFFLINE'; }
}
export class DemoFeed {
  constructor(seed = 3) { this.px = new Map(); this.s = seed; }
  anchor(sym, p) { if (!this.px.has(sym)) this.px.set(sym, p); }
  async poll(symbols, book, now) { for (const s of symbols) { const p = this.px.get(s); if (!p) continue; this.s = (this.s * 1664525 + 1013904223) >>> 0; const q = Math.max(1, p * (1 + ((this.s / 4294967296) - 0.5) * 0.0016)); this.px.set(s, q); book.set(s, Math.round(q * 20) / 20, now); } }
}
// mStock Type A REST quotes. Per tradingapi.mstock.com: GET /openapi/typea/instruments/quote/{ltp|ohlc}, repeated i=NSE:SYM-EQ, header X-Mirae-Version: 1.
// The docs show two Authorization formats ("token api_key:access_token" in text, "token access_token" in examples): we try the first, flip once on 401/403, and remember what works.
// Quote APIs are limited to ~20 req/s; max instruments per request is unstated, so we chunk at 50. NOT yet run against a live account.
export class MStockFeed {
  constructor({ apiKey, accessToken, fetchImpl = globalThis.fetch, base = 'https://api.mstock.trade', onAuthError }) { Object.assign(this, { apiKey, accessToken, fetchImpl, base, onAuthError }); this.auth = 0; }
  headers() { return { 'X-Mirae-Version': '1', Authorization: this.auth === 0 ? `token ${this.apiKey}:${this.accessToken}` : `token ${this.accessToken}` }; }
  // Paced (<= ~8 requests/s, under mStock's 10/s quote limit) and one retry on a dropped connection or a 429/5xx.
  async send(url) {
    for (let attempt = 0; ; attempt++) {
      const wait = (this.nextAt ?? 0) - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); this.nextAt = Date.now() + (this.gapMs ?? 125);
      let res; try { res = await this.fetchImpl(url, { headers: this.headers() }); } catch (e) { if (attempt === 0) { await new Promise(r => setTimeout(r, this.retryMs ?? 600)); continue; } throw new Error('network: could not reach mStock'); }
      if ((res.status === 429 || res.status >= 500) && attempt === 0) { await new Promise(r => setTimeout(r, this.retryMs ?? 600)); continue; }
      return res;
    }
  }
  async get(kind, symbols) {
    const qs = symbols.map(s => 'i=' + encodeURIComponent(s.includes(':') ? s : 'NSE:' + s + '-EQ')).join('&'), url = `${this.base}/openapi/typea/instruments/quote/${kind}?${qs}`; // F&O keys arrive as 'NFO:<tradingsymbol>'
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.send(url);
      if ((res.status === 401 || res.status === 403) && attempt === 0) { this.auth = 1 - this.auth; continue; }
      if (res.status === 401 || res.status === 403) { try { this.onAuthError?.(); } catch { /* listener */ } }
      let j = null; try { j = await res.json(); } catch { /* non-JSON */ }
      if (!res.ok || j?.error_type || (j?.status && j.status !== 'success')) throw new Error(`mStock ${kind} ${res.status}: ${j?.message || j?.error_type || 'request failed'}`);
      return j?.data ?? {};
    }
  }
  static sym(k) { return k.startsWith('NFO:') || k.startsWith('BFO:') ? k : k.replace(/^NSE:/, '').replace(/-EQ$/, ''); }
  // Full instrument list (CSV): strikes, expiries and lot sizes for F&O contracts.
  async scriptMaster() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.fetchImpl(`${this.base}/openapi/typea/instruments/scriptmaster`, { headers: this.headers() });
      if ((res.status === 401 || res.status === 403) && attempt === 0) { this.auth = 1 - this.auth; continue; }
      if (!res.ok) throw new Error('mStock scriptmaster ' + res.status); return await res.text();
    }
  }
  async poll(symbols, book, now) {
    if (!symbols.length || !this.accessToken) return;
    for (let i = 0; i < symbols.length; i += 50) { const d = await this.get('ltp', symbols.slice(i, i + 50)); for (const [k, v] of Object.entries(d)) book.set(MStockFeed.sym(k), Number(v.last_price), now); }
  }
  // Day OHLC + last price (no volume in this endpoint). Returns Map sym -> {o,h,l,c} where c is the last traded price.
  async ohlc(symbols) {
    const out = new Map(); if (!this.accessToken) return out;
    for (let i = 0; i < symbols.length; i += 50) { const d = await this.get('ohlc', symbols.slice(i, i + 50)); for (const [k, v] of Object.entries(d)) { const o = v.ohlc ?? {}, c = Number(v.last_price); if (c > 0 && o.open > 0 && o.high >= o.low) out.set(MStockFeed.sym(k), { o: +o.open, h: +o.high, l: +o.low, c }); } }
    return out;
  }
}
