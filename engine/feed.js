// One consistent price book: every ltp shown comes from the same snapshot instant, and staleness is never silent.
export class Book {
  constructor() { this.m = new Map(); this.newest = 0; }
  set(sym, ltp, ts = Date.now()) { if (!(ltp > 0)) return; const o = this.m.get(sym); if (o && (ts < o.ts || ts - (o.pushed ?? -1e9) < 5000)) return; this.m.set(sym, { ...o, ltp, ts, moved: o?.ltp === ltp ? o.moved : ts }); this.newest = Math.max(this.newest, ts); }
  // A streamed price outranks the quote API for 5 s: a quote reply can be older than the last trade already on screen.
  push(sym, ltp, ts) { if (!(ltp > 0)) return; const o = this.m.get(sym); this.m.set(sym, { ...o, ltp, ts, pushed: ts, moved: o?.ltp === ltp ? o.moved : ts }); this.newest = Math.max(this.newest, ts); }
  // Best buy and sell offers from the stream. An option's last price can be many minutes old; the offers show what it costs now.
  depth(sym, bid, ask, ts) { const o = this.m.get(sym); if (o && bid > 0 && ask >= bid) Object.assign(o, { bid, ask, depthAt: ts, noBidAt: 0 }); else if (o && bid === 0 && ask > 0) o.noBidAt = ts; }
  noBuyers(sym, now, ms = 15000) { const o = this.m.get(sym); return !!o?.noBidAt && now - o.noBidAt <= ms; }
  offers(sym, now, ms = 15000) { const o = this.m.get(sym); return o?.depthAt && now - o.depthAt <= ms ? { bid: o.bid, ask: o.ask } : null; }
  movedAt(sym) { return this.m.get(sym)?.moved ?? 0; } // when the price last changed, not when it was last asked for
  age(sym, now) { const o = this.m.get(sym); return o ? now - o.ts : Infinity; }
  pushedAt(sym) { return this.m.get(sym)?.pushed ?? 0; }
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
  constructor({ apiKey, accessToken, fetchImpl = (...a) => globalThis.fetch(...a), base = 'https://api.mstock.trade', onAuthError }) { Object.assign(this, { apiKey, accessToken, fetchImpl, base, onAuthError }); this.auth = 0; }
  headers() { return { 'X-Mirae-Version': '1', Authorization: this.auth === 0 ? `token ${this.apiKey}:${this.accessToken}` : `token ${this.accessToken}` }; }
  // Every request gives up after 20 s. Android can freeze a request when the app goes to the background; without a timeout it never settles and the app stops updating.
  async timed(url, ms = this.timeoutMs ?? 20000) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null; let to;
    const killer = new Promise((_, rej) => { to = setTimeout(() => { ac?.abort(); rej(new Error('timeout')); }, ms); });
    try {
      const r = await Promise.race([this.fetchImpl(url, ac ? { headers: this.headers(), signal: ac.signal } : { headers: this.headers() }), killer]);
      const body = k => async () => { let q; const late = new Promise((_, rej) => { q = setTimeout(() => { ac?.abort(); rej(new Error('timeout')); }, ms); }); try { return await Promise.race([r[k](), late]); } finally { clearTimeout(q); } }; // the body can freeze too, not only the headers
      return { status: r.status, ok: r.ok, json: body('json'), text: body('text') };
    } finally { clearTimeout(to); }
  }
  // Paced (<= ~8 requests/s, under mStock's 10/s quote limit) and one retry on a dropped connection or a 429/5xx.
  // lane 'hist': candle requests keep their own ~1/s pace, so a long replay never slows live prices down.
  async send(url, lane = 'live') {
    const K = lane === 'hist' ? 'nextHist' : 'nextAt', gap = lane === 'hist' ? Math.max(this.gapMs ?? 125, this.gapMs === 0 ? 0 : 1100) : this.gapMs ?? 125;
    for (let attempt = 0; ; attempt++) {
      const at = Math.max(Date.now(), this[K] ?? 0), wait = at - Date.now(); this[K] = at + gap; if (wait > 0) await new Promise(r => setTimeout(r, wait)); // slot reserved before waiting, so parallel callers cannot share one
      let res; try { res = await this.timed(url); } catch (e) { if (attempt === 0) { await new Promise(r => setTimeout(r, this.retryMs ?? 600)); continue; } throw new Error('network: could not reach mStock'); }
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
  // Historical candles (Data API: ~1 request/second). Returns [{t (epoch ms, IST wall time as UTC), o,h,l,c,v}].
  async historical(exchange, token, interval, from, to) {
    const fmt = d => new Date(d + 19800000).toISOString().slice(0, 19).replace('T', '+');
    const url = `${this.base}/openapi/typea/instruments/historical/${exchange}/${token}/${interval}?from=${fmt(from)}&to=${fmt(to)}`;
    {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await this.send(url, 'hist');
        if ((res.status === 401 || res.status === 403) && attempt === 0) { this.auth = 1 - this.auth; continue; }
        if (res.status === 401 || res.status === 403) { try { this.onAuthError?.(); } catch {} }
        let j = null; try { j = await res.json(); } catch {}
        if (!res.ok || j?.error_type) throw new Error(`mStock history ${res.status}: ${j?.message || 'request failed'}`);
        return (j?.data?.candles ?? []).map(parseCandle).filter(Boolean);
      }
    }
  }
  static sym(k) { return k.startsWith('NFO:') || k.startsWith('BFO:') ? k : k.replace(/^NSE:/, '').replace(/-EQ$/, ''); }
  // Full instrument list (CSV): strikes, expiries and lot sizes for F&O contracts.
  async scriptMaster() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.timed(`${this.base}/openapi/typea/instruments/scriptmaster`, 60000);
      if ((res.status === 401 || res.status === 403) && attempt === 0) { this.auth = 1 - this.auth; continue; }
      if (!res.ok) throw new Error('mStock scriptmaster ' + res.status); return await res.text();
    }
  }
  async poll(symbols, book, now) {
    if (!symbols.length || !this.accessToken) return;
    for (let i = 0; i < symbols.length; i += 50) { const d = await this.get('ltp', symbols.slice(i, i + 50)); for (const [k, v] of Object.entries(d)) { const s = MStockFeed.sym(k), px = Number(v.last_price); if (+v.instrument_token > 0) (this.tokens ??= new Map()).set(s, +v.instrument_token); if (px > 0) (this.last ??= new Map()).set(s, px); book.set(s, px, now); } }
  }
  // Day OHLC + last price (no volume in this endpoint). Returns Map sym -> {o,h,l,c} where c is the last traded price.
  async ohlc(symbols) {
    const out = new Map(); if (!this.accessToken) return out;
    for (let i = 0; i < symbols.length; i += 50) { const d = await this.get('ohlc', symbols.slice(i, i + 50)); for (const [k, v] of Object.entries(d)) { const o = v.ohlc ?? {}, c = Number(v.last_price); if (c > 0 && o.open > 0 && o.high >= o.low) out.set(MStockFeed.sym(k), { o: +o.open, h: +o.high, l: +o.low, c, pc: +o.close || 0 }); } }
    return out;
  }
}

// Candle row: [time, o, h, l, c, v]; time like "2024-01-01T09:15:00+05" or "+05:30". Stored as IST wall-clock in a UTC epoch (so getUTCHours() = IST hour).
export function parseCandle(r) {
  const m = String(r?.[0] ?? '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/); if (!m) return null;
  const o = +r[1], h = +r[2], l = +r[3], c = +r[4]; if (!(o > 0 && h >= l && c > 0)) return null;
  return { t: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), o, h, l, c, v: +r[5] || 0 };
}
// Instrument tokens for one exchange's tradingsymbols (e.g. NFO option contracts): Map TRADINGSYMBOL -> token.
export function exchangeTokens(csv, exchange) {
  const lines = csv.split(/\r?\n/), head = lines[0].split(',').map(h => h.trim().replace(/"/g, '').toLowerCase()), ix = k => head.indexOf(k);
  const tk = ['instrument_token', 'token', 'exchange_token'].map(ix).find(i => i >= 0), ts = ix('tradingsymbol'), ex = ix('exchange'), out = new Map();
  for (let i = 1; i < lines.length; i++) { const c = lines[i].split(',').map(v => v.trim().replace(/^"|"$/g, '')); if (!c[tk] || (c[ex] || '').toUpperCase() !== exchange) continue; const sym = (c[ts] || '').toUpperCase(); if (sym && !out.has(sym)) out.set(sym, c[tk]); }
  return out;
}
// NSE equity instrument tokens from the scrip master CSV: Map symbol -> token.
export function equityTokens(csv) {
  const lines = csv.split(/\r?\n/), head = lines[0].split(',').map(h => h.trim().replace(/"/g, '').toLowerCase()), ix = k => head.indexOf(k);
  const tk = ['instrument_token', 'token', 'exchange_token'].map(ix).find(i => i >= 0), ts = ix('tradingsymbol'), ex = ix('exchange'), ty = ix('instrument_type'), seg = ix('segment'), out = new Map();
  for (let i = 1; i < lines.length; i++) { const c = lines[i].split(',').map(s => s.trim().replace(/^"|"$/g, '')); if (!c[tk]) continue;
    if ((c[ex] || '').toUpperCase() !== 'NSE') continue; const t = (c[ty] || '').toUpperCase(); if (t && t !== 'EQ' && !/^NSE/.test((c[seg] || '').toUpperCase())) continue;
    const sym = (c[ts] || '').toUpperCase().replace(/-EQ$/, ''); if (sym && !out.has(sym)) out.set(sym, c[tk]); }
  return out;
}
