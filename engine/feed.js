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
// mStock Type A REST LTP poller. Endpoint/headers taken from tradingapi.mstock.com docs; NOT verified against a live account (needs the user's API key + daily access token).
export class MStockFeed {
  constructor({ apiKey, accessToken, fetchImpl = globalThis.fetch, base = 'https://api.mstock.trade' }) { Object.assign(this, { apiKey, accessToken, fetchImpl, base }); }
  async poll(symbols, book, now) {
    if (!symbols.length || !this.accessToken) return;
    const qs = symbols.map(s => 'i=' + encodeURIComponent('NSE:' + s + '-EQ')).join('&');
    const res = await this.fetchImpl(`${this.base}/openapi/typea/instruments/quote/ltp?${qs}`, { headers: { 'X-Mirae-Version': '1', Authorization: `token ${this.apiKey}:${this.accessToken}` } });
    if (!res.ok) throw new Error('feed http ' + res.status);
    const j = await res.json(); const d = j.data ?? {};
    for (const [k, v] of Object.entries(d)) { const sym = k.replace(/^NSE:/, '').replace(/-EQ$/, ''); book.set(sym, Number(v.last_price ?? v.ltp), now); }
  }
}
