import { summarize, tradePnl, qtyFor } from './pnl.js';
const SECTIONS = [['INTRADAY', 'Intraday'], ['SWING', 'Swing'], ['FNO', 'F&O · options']];
const KIND = { INTRADAY: 'Intraday', SWING: 'Swing', FNO: 'F&O' };
const expLabel = (e) => (e ? new Date(e + 19800000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
const f = (n) => (n == null ? '—' : n.toFixed(2));
const inr = (n) => (n < 0 ? '−₹' : '₹') + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const pct = (x) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + '%';
const dayLabel = (d) => { const x = new Date(d + 'T00:00:00Z'); return x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' }); };
const RESULT = { WON: ['Target hit', 'g'], LOST: ['Stop hit', 'r'], EXPIRED: ['Time exit', 'm'], OPEN: ['Open', 'a'], SKIPPED: ['Skipped · gapped', 'm'], UNTRACKED: ['Not tracked', 'm'] };
const AMT = 'sep.amt';
const getAmt = () => { try { return +localStorage.getItem(AMT) || 10000; } catch { return 10000; } };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function mountUI(root, engine, opts = {}) {
  root.textContent = '';
  const head = el('header', 'top');
  head.append(el('h1', null, 'SwingEdge Pro'));
  const tools = el('div', 'tools');
  const bell = el('button', 'bell'); bell.type = 'button';
  const paintBell = () => { const on = opts.bell?.get?.() ?? false; bell.textContent = on ? '🔔' : '🔕'; bell.setAttribute('aria-label', on ? 'Alerts on' : 'Alerts off'); bell.classList.toggle('off', !on); };
  bell.addEventListener('click', async () => { await opts.bell?.toggle?.(); paintBell(); toast(opts.bell?.get?.() ? 'Alerts on: you\'ll be notified when a target or stop is hit' : 'Alerts off'); });
  paintBell();
  const dot = el('span', 'dot'); dot.setAttribute('role', 'status');
  const conn = el('button', 'conn'); conn.type = 'button';
  const connLabel = el('span', null, 'Connect');
  conn.append(connLabel, dot);
  conn.addEventListener('click', () => opts.onConnect && opts.onConnect());
  tools.append(bell, conn); head.append(tools); root.append(head);

  const views = { today: el('div', 'view'), history: el('div', 'view'), pnl: el('div', 'view') };
  for (const v of Object.values(views)) root.append(v);
  const nav = el('nav', 'tabs'); const tabBtns = {};
  for (const [k, label] of [['today', 'Today'], ['history', 'History'], ['pnl', 'P/L']]) { const b = el('button', 'tab', label); b.type = 'button'; b.onclick = () => show(k); tabBtns[k] = b; nav.append(b); }
  root.append(nav);
  let tab = 'today', last = null;
  function show(k) { tab = k; for (const [n, v] of Object.entries(views)) v.hidden = n !== k; for (const [n, b] of Object.entries(tabBtns)) b.classList.toggle('on', n === k); otherSig = null; if (last) render(last); window.scrollTo(0, 0); }

  function toast(msg) { const t = el('div', 'toast', msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }

  // ---------- Today ----------
  const secs = {}, heads = {};
  // Highest confidence: one pick at most, always with its real track record (never a promise).
  const top = el('section', 'sec'); top.append(el('h2', null, 'Highest confidence')); const topList = el('div', 'list'); top.append(topList); views.today.append(top);
  const renderTop = (st) => {
    topList.textContent = ''; const c = st.confidence, p = c?.pick && st.picks.find(x => x.symbol === c.pick.symbol && x.kind === c.pick.kind);
    if (!p) { const box = el('div', 'empty'); box.append(el('div', null, 'Nothing qualifies today. A pick only appears here with a proven track record behind it.'));
      for (const w of c?.why ?? []) box.append(el('small', 'meta', w)); topList.append(box); return; }
    const r = el('div', 'row'), sym = el('span', 'sym'); sym.append(el('b', null, p.symbol), el('small', 'qty', `${p.kind === 'SWING' ? 'Swing' : 'Intraday'} · buy ${qtyFor(p.buy, getAmt(), p.lot)} shares`));
    r.append(sym, el('span', null, f(p.buy)), el('span', 'tgt', p.target == null ? `Day ${p.hold}` : f(p.target)), el('span', 'stp', f(p.stop))); topList.append(r);
    const rec = el('div', 'rec'); rec.append(el('b', null, `Won ${Math.round(c.pick.win * 100)}% of ${c.pick.n} past trades`), el('span', null, ` · average ${c.pick.avgPct >= 0 ? '+' : ''}${c.pick.avgPct}% per trade after costs · worst ${c.pick.worstPct}%${c.pick.p05Pct != null ? `, 1 in 20 lost more than ${-c.pick.p05Pct}%` : ''} · from ${c.pick.source}. Not a guarantee: ${100 - Math.round(c.pick.win * 100)}% of these lost.`));
    topList.append(rec);
  };
  for (const [kind, label] of SECTIONS) {
    const s = el('section', 'sec'), h = el('h2', null, label); s.append(h);
    const list = el('div', 'list'); s.append(list); views.today.append(s); secs[kind] = list; heads[kind] = h;
  }
  const rows = new Map(); let sig = null;
  // Live ₹ P/L for an open pick: shares (or whole lots) sized from the "amount per trade" setting, bought at the Buy price.
  const paintPnl = (node, p) => {
    const r = p.ltp != null ? tradePnl({ ...p, status: 'OPEN' }, getAmt()) : null;
    node.textContent = r ? `${r.pnl >= 0 ? '+' : ''}${inr(r.pnl).replace('−', '-')}  ${pct(r.pct)}` : '';
    node.className = 'rpnl ' + (r ? (r.pnl >= 0 ? 'g' : 'r') : '');
  };
  const build = (st) => {
    rows.clear(); for (const k of ['INTRADAY', 'FNO']) if (heads[k]) heads[k].textContent = (k === 'FNO' ? 'F&O · options' : 'Intraday') + (st.dayTrade?.[k]?.unproven ? ' · unproven, paper only' : st.dayTrade?.[k]?.rec ? ' · lab-tested, paper first' : ''); if (heads.SWING) heads.SWING.textContent = st.swingPlan?.mode === 'experimental' ? 'Swing · experimental, paper only' : 'Swing';
    for (const [kind] of SECTIONS) {
      const list = secs[kind]; list.textContent = '';
      const picks = st.picks.filter((p) => p.kind === kind);
      if (!picks.length) {
        const dt = st.dayTrade?.[kind], app = st.dayTrade?.lab?.app;
        const msg = st.reason === 'NO_DATA' ? 'No market data loaded. Connect to the internet and reopen.'
          : kind !== 'SWING' && dt?.paused ? `Paused: the strategy lab found no edge on ${st.dayTrade.lab?.days ?? 'a year of'} trading days${app ? ` (current picks averaged ${app.meanR}R over ${app.trades} trades)` : ''}.${dt.reason === 'fno-no-target' ? ' The winning intraday setting has no fixed target, which options picks need.' : ''} To see unproven picks anyway: Connect → Strategy lab.`
          : kind !== 'SWING' && st.feed === 'OFFLINE' ? 'Intraday needs a live feed. Tap Connect to add your API key.'
          : kind !== 'SWING' && (st.session === 'PRE' || st.window === 'BEFORE') ? (kind === 'FNO' ? 'Option picks lock at 09:30 IST' : 'Intraday picks lock at 09:30 IST')
          : kind !== 'SWING' && st.window === 'PASSED' ? (kind === 'FNO' ? 'Option picks are issued 09:30–10:30 IST' : 'Intraday picks are issued 09:30–10:30 IST')
          : kind !== 'SWING' && st.session === 'CLOSED' ? 'Market closed'
          : kind === 'SWING' && st.reason !== 'NO_DATA' && !st.swingPlan ? 'Waiting for tonight\'s swing plan (updates after market close).'
          : kind === 'SWING' && st.swingPlan?.mode === 'paused' ? `Swing paused: no strategy passes the strict tests right now (${(st.swingPlan.reasons || []).join('; ') || 'checks failed'}).`
          : kind === 'SWING' && st.swingPlan && !st.swingPlan.gateOn ? `Market filter off: only ${Math.round((st.swingPlan.breadth || 0) * 100)}% of stocks are in uptrends. No new swing buys until it turns on.`
          : kind === 'SWING' && st.swingBreadth != null && st.swingBreadth < 0.5 ? `Weak market: only ${Math.round(st.swingBreadth * 100)}% of stocks are in uptrends (need 50%). Swing buys are paused; in the 5-year test, buying in markets like this lost money.`
          : 'No qualifying setups today';
        list.append(el('p', 'empty', msg)); continue;
      }
      const hdr = el('div', 'row hdr'); for (const t of ['Stock', 'Buy', 'Target', 'Stop']) hdr.append(el('span', null, t)); list.append(hdr);
      for (const p of picks) {
        const r = el('div', 'row'), sym = el('span', 'sym'); sym.append(el('b', null, p.kind === 'FNO' ? p.name : p.symbol));
        const ltp = el('small', 'ltp', f(p.ltp));
        const q = qtyFor(p.buy, getAmt(), p.lot);
        if (p.kind === 'SWING' && p.hold) sym.append(el('small', 'meta', p.entered === false ? `Enter at next open · exit by day ${p.hold}` : `Exit by day ${p.hold}${p.target == null ? ' (no fixed target)' : ''}`));
        sym.append(el('small', 'qty', p.kind === 'FNO' ? `Buy ${q / p.lot} lot${q / p.lot > 1 ? 's' : ''} (${q})` : `Buy ${q} share${q > 1 ? 's' : ''}`));
        if (p.kind === 'FNO') sym.append(el('small', 'meta', 'Expiry ' + expLabel(p.expiry)));
        const line = el('small', 'pline'), pnl = el('span', 'rpnl'); line.append(ltp, pnl); sym.append(line); paintPnl(pnl, p);
        r.append(sym, el('span', null, f(p.buy)), el('span', 'tgt', p.target == null && p.kind === 'SWING' ? `Day ${p.hold}` : f(p.target)), el('span', 'stp', f(p.stop)));
        list.append(r); rows.set(p.kind + ':' + p.symbol, { ltp, pnl, last: p.ltp });
      }
    }
  };
  const renderToday = (st) => {
    const key = st.picks.map((p) => [p.kind, p.symbol, p.buy, p.target, p.stop].join(':')).join('|') + '#' + [st.session, st.window, st.reason, st.feed === 'OFFLINE', st.swingBreadth, JSON.stringify(st.swingPlan), JSON.stringify(st.dayTrade), st.picks.map(p => p.entered).join('')].join(',');
    if (key !== sig) { sig = key; build(st); } renderTop(st);
    for (const p of st.picks) {
      const r = rows.get(p.kind + ':' + p.symbol); if (!r || p.ltp === r.last) continue;
      r.ltp.textContent = f(p.ltp); paintPnl(r.pnl, p);
      if (p.ltp != null && r.last != null) { const c = p.ltp > r.last ? 'up' : 'down'; r.ltp.classList.remove('up', 'down'); void r.ltp.offsetWidth; r.ltp.classList.add(c); }
      r.last = p.ltp;
    }
  };

  // ---------- History ----------
  const renderHistory = (st) => {
    const v = views.history; v.textContent = '';
    const all = [...st.picks.map((p) => ({ ...p, status: 'OPEN' })), ...st.history].filter((x) => x.day);
    if (!all.length) { v.append(el('p', 'empty card', 'No recommendations yet. Every pick the app gives is saved here with its result.')); return; }
    const amt = getAmt(), days = new Map();
    for (const x of all) { if (!days.has(x.day)) days.set(x.day, []); days.get(x.day).push(x); }
    for (const day of [...days.keys()].sort().reverse()) {
      const s = el('section', 'sec'); s.append(el('h2', null, dayLabel(day)));
      const list = el('div', 'list');
      for (const x of days.get(day).sort((a, b) => a.kind.localeCompare(b.kind) || a.symbol.localeCompare(b.symbol))) {
        const r = el('div', 'hrow'), left = el('div', 'hl'), right = el('div', 'hr');
        const name = el('div', 'hname'); name.append(el('b', null, x.name || x.symbol), el('span', 'tag', KIND[x.kind] || x.kind));
        left.append(name, el('div', 'hlv', `Buy ${f(x.buy)} · Tgt ${f(x.target)} · SL ${f(x.stop)}${x.lot ? ' · lot ' + x.lot : ''}`));
        const [label, tone] = x.status === 'OPEN' && x.closing ? ['Closing…', 'm'] : RESULT[x.status] ?? [x.status, 'm'];
        right.append(el('span', 'chip ' + tone, label));
        if (x.status === 'UNTRACKED' && x.why) right.append(el('div', 'hp m', x.why + ' · retrying'));
        const p = tradePnl(x, amt);
        if (p) right.append(el('div', 'hp ' + (p.pnl >= 0 ? 'g' : 'r'), `${x.status === 'OPEN' ? 'LTP ' + f(x.ltp) : 'Exit ' + f(x.exit)} · ${p.pnl >= 0 ? '+' : ''}${inr(p.pnl).replace('−', '-')} (${pct(p.pct)})`));
        r.append(left, right); list.append(r);
      }
      s.append(list); v.append(s);
    }
  };

  // ---------- P/L ----------
  const renderPnl = (st) => {
    const v = views.pnl; v.textContent = '';
    const amt = getAmt(), s = summarize(st.history, st.picks, amt);
    const set = el('div', 'card amt'); set.append(el('span', null, 'Amount per trade'));
    const inp = el('input'); inp.type = 'number'; inp.inputMode = 'numeric'; inp.min = '500'; inp.step = '500'; inp.value = String(amt);
    inp.onchange = () => { const n = Math.max(500, Math.round(+inp.value || 10000)); try { localStorage.setItem(AMT, String(n)); } catch {} otherSig = null; sig = null; render(last); };
    set.append(inp); v.append(set);
    const big = el('div', 'card hero'); big.append(el('span', null, 'Realised P/L'), el('b', s.realised >= 0 ? 'g' : 'r', inr(s.realised)));
    big.append(el('small', null, `${s.n} closed trade${s.n === 1 ? '' : 's'} · after est. charges`)); v.append(big);
    const grid = el('div', 'grid');
    const tile = (k, val, cls) => { const t = el('div', 'card tile'); t.append(el('span', null, k), el('b', cls || null, val)); grid.append(t); };
    tile('Open P/L', inr(s.unrealised), s.unrealised >= 0 ? 'g' : 'r');
    tile('Win rate', s.n ? Math.round((s.wins / s.n) * 100) + '%' : '—');
    tile('Best trade', s.n ? inr(s.best) : '—', 'g'); tile('Worst trade', s.n ? inr(s.worst) : '—', 'r');
    tile('Intraday', s.intraday.n ? `${inr(s.intraday.pnl)} · ${s.intraday.n}` : '—', s.intraday.pnl >= 0 ? 'g' : 'r');
    tile('Swing', s.swing.n ? `${inr(s.swing.pnl)} · ${s.swing.n}` : '—', s.swing.pnl >= 0 ? 'g' : 'r');
    tile('F&O', s.fno.n ? `${inr(s.fno.pnl)} · ${s.fno.n}` : '—', s.fno.pnl >= 0 ? 'g' : 'r');
    v.append(grid);
    if (s.days.length) {
      const sec = el('section', 'sec'); sec.append(el('h2', null, 'By day')); const list = el('div', 'list');
      for (const d of s.days) { const r = el('div', 'drow'); r.append(el('span', null, dayLabel(d.day)), el('span', 'm', `${d.n} trade${d.n === 1 ? '' : 's'}`), el('b', d.pnl >= 0 ? 'g' : 'r', inr(d.pnl))); list.append(r); }
      sec.append(list); v.append(sec);
    } else v.append(el('p', 'empty card', 'P/L appears here once a pick hits its target, its stop, or its time exit.'));
    v.append(el('p', 'note', `Assumes ₹${amt.toLocaleString('en-IN')} per pick, bought at the shown Buy price. Options are bought in whole lots (at least 1 lot, even if that is above the amount). Charges estimated at 0.25% (swing), 0.08% (intraday) and 1% (options) round trip.`));
  };

  let otherSig = null;
  function render(st) {
    st = { ...st, history: st.history ?? [] }; last = st;
    dot.className = 'dot ' + String(st.feed).toLowerCase(); dot.title = st.feed; dot.setAttribute('aria-label', 'Feed ' + st.feed);
    connLabel.textContent = st.feed === 'OFFLINE' ? 'Connect' : st.feed === 'DELAYED' ? 'Delayed' : st.feed === 'READY' ? 'Ready' : 'Live';
    if (tab === 'today') return renderToday(st);
    // History/P-L: redraw when the trade set or any live price behind an open position changes
    const k = tab + '#' + st.history.length + '#' + st.history.map((h) => h.status[0] + (h.tries ?? '')).join('') + '#' + st.picks.map((p) => p.symbol + p.buy + ':' + p.ltp).join('|');
    if (k === otherSig) return; otherSig = k;
    (tab === 'history' ? renderHistory : renderPnl)(st);
  }
  show('today');
  render(engine.getState());
  return engine.onUpdate(render);
}
