import { summarize, tradePnl, qtyFor, sharesFor } from './pnl.js'; import { makeNight, planMode, setPlan, nextSession } from './night.js'; import { optionNote } from './fnonote.js';
const SECTIONS = [['DIP', 'Big-drop days'], ['GAP', 'Nifty gap option (F&O)'], ['SWING', 'Swing'], ['INTRADAY', 'Intraday'], ['FNO', 'Options (F&O)']];
const KIND = { DIP: 'Big-drop day', INTRADAY: 'Intraday', SWING: 'Swing', FNO: 'F&O' };
const expLabel = (e) => (e ? new Date(e + 19800000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
const f = (n) => (n == null ? '—' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const sgn = (n) => (n > 0 ? '+' : '') + inr(n);
const p1 = (n) => Math.abs(n) < 0.05 ? '0.0%' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1) + '%';
const inr = (n) => (n < 0 ? '−₹' : '₹') + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const pct = (x) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + '%';
const dayLabel = (d) => { const x = new Date(d + 'T00:00:00Z'); return x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' }); };
const RESULT = { WON: ['Target hit', 'g'], LOST: ['Stop hit', 'r'], EXPIRED: ['Time exit', 'm'], TRAIL: ['Trailing stop', 'g'], OPEN: ['Open', 'a'], SKIPPED: ['Skipped, gapped', 'm'], UNTRACKED: ['Not tracked', 'm'] };
const AMT = 'sep.amt';
const getAmt = () => { try { return +localStorage.getItem(AMT) || 10000; } catch { return 10000; } };
const PORT = 'sep.port', getPort = () => { try { return +localStorage.getItem(PORT) || 150000; } catch { return 150000; } }; // rupees for the whole momentum + gold portfolio
const NOGOLD = 'sep.noGold', noGold = () => { try { return localStorage.getItem(NOGOLD) === '1'; } catch { return false; } };
const rotView = (r) => (r && r.alt && noGold() ? { ...r, ret: r.stocksRet ?? r.ret, test: r.alt.test, old: r.alt.old, y22: r.alt.y22, tax: r.alt.tax, gold: null } : r); // the same portfolio without its gold part
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const cell = (k, v, cls) => { const c = el('span', 'nv ' + (cls || '')); c.append(el('small', null, k), document.createTextNode(v)); return c; };

export function mountUI(root, engine, opts = {}) {
  root.textContent = '';
  const head = el('header', 'top');
  head.append(el('h1', null, 'SwingEdge Pro'));
  const tools = el('div', 'tools');
  const bell = el('button', 'bell'); bell.type = 'button';
  const paintBell = () => { const on = opts.bell?.get?.() ?? false; bell.textContent = on ? '🔔' : '🔕'; bell.setAttribute('aria-label', on ? 'Alerts on' : 'Alerts off'); bell.classList.toggle('off', !on); };
  bell.addEventListener('click', async () => { await opts.bell?.toggle?.(); paintBell(); toast(opts.bell?.get?.() ? 'Alerts on: a voice says mStock at each order time' : 'Alerts off'); });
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
  function show(k) { tab = k; for (const [n, v] of Object.entries(views)) v.hidden = n !== k; for (const [n, b] of Object.entries(tabBtns)) b.classList.toggle('on', n === k); otherSig = null; otherBase = null; if (last) render(last); window.scrollTo(0, 0); }

  function toast(msg) { const t = el('div', 'toast', msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }

  // ---------- Today ----------
  const secs = {}, heads = {};
  // Highest confidence: one pick at most, always with its real track record (never a promise).
  const top = el('section', 'sec'); top.append(el('h2', null, 'Highest confidence')); const topList = el('div', 'list'); top.append(topList); views.today.append(top);
  const renderTop = (st) => {
    topList.textContent = ''; const c = st.confidence, p = c?.pick && st.picks.find(x => x.symbol === c.pick.symbol && x.kind === c.pick.kind);
    top.hidden = !p || !!st.rotation?.on || !!st.night?.plan; if (top.hidden) return; // no empty box on the main screen: it appears only when a pick has earned it
    const r = el('div', 'row'), sym = el('span', 'sym'); const tl = el('span', 'sl'); tl.append(el('b', null, p.symbol), el('small', 'qty', `${p.kind === 'SWING' ? 'Swing' : 'Intraday'} · ${qtyFor(p.buy, getAmt(), p.lot)} shares`)); sym.append(tl);
    r.append(sym, cell('Buy', f(p.buy)), p.target == null ? cell('Exit', p.trail ? 'Trailing' : `Day ${p.hold}`, 'tgt') : cell('Target', f(p.target), 'tgt'), cell('Stop', f(p.stop), 'stp')); topList.append(r);
    const rec = el('div', 'rec'); rec.append(el('b', null, `Won ${Math.round(c.pick.win * 100)}% of ${c.pick.n} test trades`), el('span', null, ` · average ${c.pick.avgPct >= 0 ? '+' : ''}${c.pick.avgPct}% per trade after costs · worst ${c.pick.worstPct}%${c.pick.p05Pct != null ? `, 1 in 20 lost more than ${-c.pick.p05Pct}%` : ''} · from ${c.pick.source}. Not a guarantee: ${100 - Math.round(c.pick.win * 100)}% of these lost.`));
    topList.append(rec);
  };
  const stamp = el('p', 'stamp'); views.today.prepend(stamp);
  // Momentum portfolio: the one strategy that clearly beat the index in testing. Shown first, always next to the index and its worst fall.
  const rotSec = el('section', 'sec'), rotH = el('h2', null, 'Monthly plan'), rotList = el('div', 'list'); rotSec.append(rotH, rotList); const planBox = el('div'); views.today.append(planBox); let rotWhy = false;
  const dm = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const rotLive = []; // small updaters that refresh prices in place, so the screen is not rebuilt on every tick
  const renderRot = (r0) => { const r = rotView(r0);
    rotSec.hidden = !r || (planMode() === 'daily' && !!last?.night?.plan); if (rotSec.hidden || document.activeElement?.closest?.('.port')) return; rotList.textContent = ''; rotLive.length = 0; const W = r.gold?.w ?? 0, amt = getPort() * (1 - W) / r.n, T = r.test, P = (x) => p1(x * 100), whole = (x) => Math.round(Math.abs(x) * 100) + '%';
    rotH.textContent = 'Monthly plan'; rotH.append(el('span', 'chip ' + (r.on ? 'a' : 'm'), r.on ? 'Paper first' : 'Paused'));
    const nowI = new Date(Date.now() + 19800000), today = nowI.toISOString().slice(0, 10), mins = nowI.getUTCHours() * 60 + nowI.getUTCMinutes(), bought = !r.waiting && today > r.day && mins >= 555 && ![0, 6].includes(nowI.getUTCDay()) && !(last?.holiday); // the open after the plan's day has passed
    rotList.append(el('p', 'say', !r.on ? 'Paused: ' + r.why.join('; ') + '. Do not add new stocks.'
      : r.waiting ? `Starts tonight on paper: ${W ? `${Math.round((1 - W) * 100)}% in the ${r.n} strongest stocks and ${Math.round(W * 100)}% in a gold ETF` : `the ${r.n} strongest stocks`}, bought at the next open and reviewed about once a month.`
      : bought && (r.buy.length || r.sell.length) ? `${r.hold.length ? 'Review changes were made' : 'Bought'} on paper at today\'s open. Results appear after tonight\'s update.`
      : !r.hold.length ? `First purchase on paper at the next open: ${W ? `${Math.round((1 - W) * 100)}% split` : 'split'} equally across these ${r.n} stocks${W ? ` and ${Math.round(W * 100)}% in gold` : ''}.`
      : r.buy.length || r.sell.length ? `Review day. Make these changes at the next open${W ? `, and bring gold back to ${Math.round(W * 100)}%` : ''}.` : `Nothing to do. Next review in ${r.next} trading day${r.next === 1 ? '' : 's'}.`));
    if (!r.waiting && r.hold.length) { const L = r.hold.map((x) => (x.ltp ?? x.last) / x.last - 1), gl = r.gold?.ltp ? r.gold.ltp / r.gold.last - 1 : 0, now = (1 + r.ret) * (1 + (1 - W) * L.reduce((a, b) => a + b, 0) / r.hold.length + W * gl) - 1, g = el('div', 'cmp'), box = (k, v, c) => { const b = el('div'); b.append(el('small', null, k), el('b', c, v)); return b; };
      const tot = (v) => `${sgn(Math.round(getPort() * v))} (${P(v)})`, pb = box('Portfolio', tot(now), now >= 0 ? 'g' : 'r'); rotLive.push((q0) => { const q = rotView(q0), av = q.hold.reduce((a, h) => a + (h.ltp ?? h.last) / h.last - 1, 0) / q.hold.length, v = (1 + q.ret) * (1 + (1 - W) * av + W * (q.gold?.ltp ? q.gold.ltp / q.gold.last - 1 : 0)) - 1; pb.lastChild.textContent = tot(v); pb.lastChild.className = v >= 0 ? 'g' : 'r'; });
      g.append(pb, box(`Nifty 500 to ${dm(r.day)}`, P(r.idxRet), r.idxRet >= 0 ? 'g' : 'r')); rotList.append(g); }
    const held = (x) => sharesFor(amt, x.entry), money = (x, n, v) => (held(x) ? `${sgn(Math.round(held(x) * x.entry * v))} (${P(v)})` : P(v)); // rupees use the portfolio size above; the % already includes costs
    const stock = (x, sub, val, cls, live) => { const w = el('div', 'prow'), l = el('div'), q = el('div', 'pr'); l.append(el('b', null, x.symbol), el('small', null, sub)); q.append(el('b', cls, val)); if (x.ltp != null || x.last != null) { const px = el('small', null, f(x.ltp ?? x.last)), vb = q.firstChild; q.append(px); rotLive.push((_, at) => { const n = at.get(x.symbol); if (n == null) return; px.textContent = f(n); if (live) { const v = live(n); vb.textContent = money(x, n, v); vb.className = v >= 0 ? 'g' : 'r'; } }); } w.append(l, q); return w; };
    const sh = (p) => { const n = sharesFor(amt, p); return n ? `${n} share${n > 1 ? 's' : ''} for ${inr(n * p)}` : 'Skip it: one share is too big for this portfolio size'; };
    let goldRow = null; if (r.gold && r.on) { const gp = r.gold.ltp ?? r.gold.last, spent = (r.hold.length ? r.hold : r.buy).reduce((a, x) => a + sharesFor(amt, x.entry ?? x.last) * (x.entry ?? x.last), 0), n = Math.max(0, Math.floor((getPort() - spent) / gp)); /* gold also takes the money whole shares leave over */ goldRow = stock(r.gold, `Gold ETF, ${n.toLocaleString('en-IN')} units`, (r.waiting || !r.hold.length) && !bought ? 'Buy' : inr(n * gp), 'm'); }
    if (r.sell.length) { rotList.append(el('div', 'sub', 'Sell')); for (const k of r.sell) { const x = r.hold.find((h) => h.symbol === k) ?? { symbol: k }; const n = x.entry ? held(x) : 0; if (x.entry && !n) continue; rotList.append(stock(x, n ? `Sell ${n} share${n > 1 ? 's' : ''}` : 'Sell all', x.pct == null ? '' : P(x.pct), x.pct >= 0 ? 'g' : 'r')); } }
    const small = (L) => { if (L.length) rotList.append(el('p', 'say m', `One share is too big for this portfolio size: ${L.map((x) => x.symbol).join(', ')}.`)); };
    if (r.buy.length && r.on) { rotList.append(el('div', 'sub', bought ? 'Bought today' : 'Buy')); if (goldRow && !r.hold.length) rotList.append(goldRow); for (const x of r.buy.filter((x) => sharesFor(amt, x.ltp ?? x.last))) rotList.append(stock(x, sh(x.ltp ?? x.last), bought ? '' : 'Buy', 'g')); small(r.buy.filter((x) => !sharesFor(amt, x.ltp ?? x.last))); }
    const keep = r.hold.filter((h) => !r.sell.includes(h.symbol)); if (keep.length) { rotList.append(el('div', 'sub', 'Holding'));
      for (const x of keep.filter(held)) { const v = (1 + x.pct) * ((x.ltp ?? x.last) / x.last) - 1, n0 = held(x); rotList.append(stock(x, `${n0} share${n0 > 1 ? 's' : ''} at ${f(x.entry)}${x.skip ? '. Falling hard, do not buy now' : ''}`, money(x, x.ltp ?? x.last, v), v >= 0 ? 'g' : 'r', (n) => (1 + x.pct) * (n / x.last) - 1)); } if (goldRow) rotList.append(goldRow); small(keep.filter((x) => !held(x))); }
    const d = el('details', 'why'); d.open = rotWhy; d.addEventListener('toggle', () => { rotWhy = d.open; }); d.append(el('summary', null, 'Settings and rules'), portInput()); const pick = planPick(); if (pick) d.append(pick);
    const t = el('table', 'lab in'), tr = (a, tag) => { const w = el('tr'); for (const c of a) w.append(el(tag || 'td', null, c)); return w; }, yr = (x) => x.slice(0, 4), O = r.old;
    const w0 = (x) => (x < 0 ? '−' : '+') + whole(x), fl = (c, x) => `${w0(c)}, −${whole(x)}`; t.append(tr(['Year, worst fall', 'This', 'Nifty 500'], 'th')); if (r.first && W) t.append(tr(['2005 to 2010', fl(r.first.cagr, r.first.dd), fl(r.first.idx, r.first.idxDd)])); if (O) t.append(tr([`${yr(O.from)} to ${yr(O.to)}`, fl(O.cagr, O.dd), fl(O.idxCagr, O.idxDd)])); if (r.y22) t.append(tr(['2022', w0(r.y22.cagr), w0(r.y22.idx)])); t.append(tr([`${yr(T.from)} to now`, fl(T.cagr, T.dd), fl(T.idxCagr, T.idxDd)]));
    if (r0.alt) { const w = el('label', 'port'), i = el('select'); for (const [v, k] of [['0', '30%'], ['1', 'None']]) { const o = el('option', null, k); o.value = v; i.append(o); } i.value = noGold() ? '1' : '0'; i.onchange = () => { try { localStorage.setItem(NOGOLD, i.value); } catch {} i.blur(); sig = null; otherSig = null; render(last); }; w.append(el('span', null, 'Gold share'), i); d.append(w); }
    d.append(...howTo('monthly'), el('h4', 'ah', 'Test results'), t);
    for (const x of [`After costs. After tax too, about ${Math.round((r.tax ?? 0) * 100)}% a year since 2011.`, 'It can lose money for a year or more. In the 2008 crash it fell by more than half.', ...(r0.alt ? [`Without gold it earns more but falls further: ${whole(r0.alt.old.dd)} at worst from 2011 to 2021, instead of ${whole(r0.old.dd)}.`] : []), `It holds the ${r.n} strongest of the 300 most-traded shares, in equal amounts, and sells one only when it leaves the top ${r.n * 2} at a review. No target, no stop.`]) d.append(el('p', 'say', x)); rotList.append(d);
  };
  // Plain steps, for reading once. The day's own list stays above.
  const HOW = { daily: ['First day, 3:20 pm: open mStock and buy every share in the list. Choose Delivery and Market.', 'Next day: do nothing.', 'From the third day, 9:00 am: sell every share. Choose Delivery and Limit, and type the price shown in this app.', '9:12 am: cancel the orders that did not sell. Keep those shares.', '3:20 pm: buy back only the shares that sold, the same number of each. Choose Delivery and Market.', 'Repeat steps 3 to 5 every trading day. This app tells you when the list changes.'],
    monthly: ['Starting now? Buy every share under Holding and the gold ETF once. Choose Delivery and Market.', 'Then do nothing until the review, about once a month.', 'On review day at 9:15 am, sell and buy what this app shows. A voice tells you when.'] };
  function howTo(k) { const o = el('ol', 'how'); for (const x of HOW[k]) o.append(el('li', null, x)); const b = el('button', 'test', 'Test the mStock alert'); b.type = 'button'; b.onclick = async () => toast((await opts.testAlert?.()) ? 'Alert in 5 seconds. Turn up the alarm volume.' : 'Allow notifications for this app first'); return [el('h4', 'ah', 'How to follow it'), o, b]; }
  function planPick() { if (!last?.night?.plan) return null; const w = el('label', 'port'), i = el('select'); for (const [v, k] of [['monthly', 'Monthly'], ['daily', 'Daily (paper)']]) { const o = el('option', null, k); o.value = v; i.append(o); } i.value = planMode(); i.onchange = () => { setPlan(i.value); i.blur(); opts.onPlan?.(i.value); sig = null; night.reset(); render(last); window.scrollTo(0, 0); }; w.append(el('span', null, 'Plan to follow'), i); return w; }
  function portInput() { const w = el('label', 'port'), i = el('input'); i.type = 'number'; i.inputMode = 'numeric'; i.min = '10000'; i.step = '10000'; i.value = String(getPort()); i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); }; i.onchange = () => { try { localStorage.setItem(PORT, String(Math.max(10000, Math.round(+i.value || 150000)))); } catch {} i.blur(); sig = null; night.reset(); render(last); }; w.append(el('span', null, 'Portfolio size, ₹'), i); return w; }
  const night = makeNight({ el, f, inr, sgn, p1, dm, dayLabel, getPort, portInput, planPick, howTo }); planBox.append(night.sec, rotSec);
  const testBox = el('details', 'fold tests'), testIn = el('div'); testBox.append(el('summary', null, 'Paper tests'), testIn);
  for (const [kind, label] of SECTIONS) {
    const s = el('section', 'sec'), h = el('h2', null, label); s.append(h);
    const list = el('div', 'list'); s.append(list); views.today.append(s); secs[kind] = list; heads[kind] = h;
  }
  const offBtn = el('button', 'btn offbtn', 'Switch off unproven picks'); offBtn.onclick = () => { try { localStorage.setItem('sep.showUnproven', 'false'); } catch {} location.reload(); }; views.today.append(offBtn, testBox);
  const rows = new Map(); let sig = null;
  // Live ₹ P/L for an open pick: shares (or whole lots) sized from the "amount per trade" setting, bought at the Buy price.
  const paintPnl = (node, p) => {
    const r = p.ltp != null && !p.waiting ? tradePnl({ ...p, status: 'OPEN' }, getAmt()) : null;
    node.textContent = r ? `${r.pnl >= 0 ? '+' : ''}${inr(r.pnl)}  ${pct(r.pct)}` : '';
    node.className = 'rpnl ' + (r ? (r.pnl >= 0 ? 'g' : 'r') : '');
  };
  const paintNote = (n, p, st) => { const L = optionNote(p, { amt: getAmt(), now: Date.now(), open: st.session === 'OPEN' }), k = JSON.stringify(L); if (n.dataset.k === k) return; n.dataset.k = k; n.replaceChildren(...L.map(([c, t]) => el('p', c, t))); };
  // Under the swing picks: the lead strategy's paper trades and an honest scoreboard for every strategy being tested.
  const swingExtra = (list, sp) => {
    if (!sp?.lanes) return; const paper = sp.mode === 'paused' ? (sp.paper ?? []).filter((x) => x.open) : [];
    if (paper.length) { const h = el('div', 'sub'); h.append(el('b', null, 'Paper trades'), el('span', null, 'Tracked to test the strategies. Not picks to buy.')); list.append(h);
      for (const x of paper) { const r = el('div', 'prow'), l = el('div'); l.append(el('b', null, x.symbol), el('small', null, x.lane ?? ''), el('small', null, x.waiting ? `Enters at next open, near ${f(x.buy)}` : `In ${f(x.entry)} · stop ${f(x.stop)} · day ${x.dayNo} of ${x.hold}`));
        const q = el('div', 'pr'); q.append(el('b', x.waiting ? 'm' : x.pct >= 0 ? 'g' : 'r', x.waiting ? 'New' : p1(x.pct)), el('small', null, x.waiting ? '' : f(x.last))); r.append(l, q); list.append(r); } }
    const d = el('details', 'why'), sm = el('summary', null, 'How each strategy is doing'); d.open = whyOpen; d.addEventListener('toggle', () => { whyOpen = d.open; }); d.append(sm);
    for (const ln of sp.lanes) { const b = el('div', 'lane'), t = el('div', 'lh'); t.append(el('b', null, ln.name), el('span', 'chip ' + (ln.on ? 'g' : 'm'), ln.on ? 'On' : 'Off')); b.append(t);
      if (ln.test) b.append(el('p', null, `4-year test: ${ln.test.n} trades, ${Math.round(ln.test.win * 100)}% won, ${p1(ln.test.cagr * 100)} a year, worst fall ${Math.round(ln.test.maxDD * 100)}%.`));
      b.append(el('p', null, ln.fwd?.n ? `Paper so far: ${ln.fwd.n} finished, average ${ln.fwd.meanR >= 0 ? '+' : '−'}${Math.abs(ln.fwd.meanR).toFixed(2)} times the amount risked.` : 'Paper so far: no finished trades yet.'));
      if (!ln.on && ln.reasons?.length) b.append(el('p', 'm', 'Off because: ' + ln.reasons.join('; ') + '.')); d.append(b); }
    list.append(d);
  };
  let whyOpen = false, dipOpen = false;
  const pc2 = (x) => (Math.abs(x) < 5e-5 ? '' : x > 0 ? '+' : '−') + Math.abs(x * 100).toFixed(2) + '%';
  // One line on what today's open meant for the big-drop rule.
  const dipMsg = (st) => { const d = st.dip?.today, move = d?.market == null ? '' : `The market opened ${pc2(d.market)} today. `;
    return st.holiday ? 'Market holiday today.' : d && !d.ok ? 'Could not check today\'s open: the nightly prices do not match mStock\'s. No trade today.'
      : d?.late ? `${move}The rule had ${d.n} stock${d.n === 1 ? '' : 's'} to buy, but the app was opened after 9:30, too late to follow it.` : d?.act ? `${move}No large stock fell 3% or more at the open, so nothing to buy.`
      : d ? `${move}Nothing to buy. This rule waits for a drop of 1% or more.` : st.session === 'OPEN' && st.feed === 'OFFLINE' ? 'Needs live prices. Tap Connect to sign in to mStock.' : 'Trades only when the market opens 1% or more down, about 8 days a year.'; };
  const LOTN = 65, gapMsg = (st) => { const g = st.gap?.today, mv = g?.g == null ? '' : `Nifty opened ${pc2(g.g)}. `; return st.holiday ? 'Market holiday today.' : g?.late ? 'The app was opened after 9:30, too late for today. The nightly record still counts the day.' : g?.ok === false ? 'Could not check today: no Nifty future in mStock\'s list.' : g ? `${mv}No trade: it needs 0.4% or more, up or down.` : st.session === 'OPEN' && st.feed === 'OFFLINE' ? 'Needs live prices. Tap Connect to sign in to mStock.' : 'Trades when Nifty opens 0.4% or more up or down, about 1 day in 4.'; };
  let gapOpen = false; const gapExtra = (list, st) => { const P = st.gap?.plan, g = st.gap?.today; if (!P) return;
    if (g?.key) { const w = el('div', 'prow'), l = el('div'), q = el('div', 'pr'), v = g.ltp ? g.ltp / g.buy - 1 : 0; l.append(el('b', null, g.name), el('small', null, `Nifty opened ${pc2(g.g)}. Paper buy ${f(g.buy)}, 1 lot costs ${inr(g.buy * g.lot)}`)); const b = el('b', v >= 0 ? 'g' : 'r', `${sgn(Math.round(v * g.buy * g.lot))} (${p1(v * 100)})`), c = el('small', null, g.exit ? 'Sold ' + f(g.exit) : 'Sell at 3:20 pm'); q.append(b, c); w.append(l, q); list.append(w); }
    const d = el('details', 'why'); d.open = gapOpen; d.addEventListener('toggle', () => { gapOpen = d.open; }); d.append(el('summary', null, 'Results and rules')); const t = el('table', 'lab in'), tr = (a, tag) => { const w = el('tr'); for (const c of a) w.append(el(tag || 'td', null, c)); return w; }; t.append(tr(['After costs', 'Average trade', 'Won'], 'th')); for (const x of P.test) t.append(tr([x.name, p1(x.avg * 100), `${Math.round(x.win * 100)}% of ${x.n}`])); d.append(t);
    const F = P.fwd; for (const x of [F?.n ? `On paper since ${dm(P.start)}: ${F.n} trade${F.n === 1 ? '' : 's'}, ${F.win} won, ${sgn(F.rs)} with one lot.` : `Paper record starts ${dm(P.start)}.`, 'When the Nifty future opens 0.4% or more up, buy the at-the-money call. When it opens 0.4% or more down, buy the put. Sell at 3:20 pm.', 'About half the trades lose, and one can lose 90% of what you paid. The gain disappears if you pay 10% above the first price, and it may not last.']) d.append(el('p', 'say', x));
    if (P.days?.length) for (const x of P.days) { const w = el('div', 'prow'), l = el('div'), q = el('div', 'pr'); l.append(el('b', null, x.name), el('small', null, `${dm(x.d)}, ${f(x.buy)} to ${f(x.exit)}`)); q.append(el('b', x.r >= 0 ? 'g' : 'r', sgn(Math.round((x.exit - x.buy) * LOTN)))); w.append(l, q); d.append(w); } list.append(d); };
  const dipExtra = (list, dip) => { const P = dip?.plan; if (!P?.test?.length) return; const d = el('details', 'why'); d.open = dipOpen; d.addEventListener('toggle', () => { dipOpen = d.open; }); d.append(el('summary', null, 'Results and rules'));
    const t = el('table', 'lab in'), tr = (a, tag) => { const w = el('tr'); for (const c of a) w.append(el(tag || 'td', null, c)); return w; }; t.append(tr(['After costs', 'Average day', 'Good days'], 'th'));
    for (const x of P.test) { const w = tr([x.name, p1(x.net * 100), `${Math.round(x.good * 100)}% of ${x.days}`]); w.lastChild.className = ''; t.append(w); } d.append(t);
    const F = P.fwd; for (const x of [F?.days ? `On paper since ${dm(P.start)}: ${F.days} day${F.days === 1 ? '' : 's'}, average ${p1(F.net * 100)}.` : `Paper record starts ${dm(P.start)}.`, 'When the 200 most-traded stocks open 1% or more down on average, buy up to 5 that opened 3% or more down, at the opening price. Sell by 3 pm.', `The worst day in testing lost ${Math.round(Math.abs(Math.min(...P.test.map((x) => x.worst))) * 100)}%, and one stock lost ${Math.round(Math.abs(Math.min(...P.test.map((x) => x.worstTrade))) * 100)}%.`]) d.append(el('p', 'say', x)); list.append(d); };
  const gateMsg = (sp) => ((sp.breadth ?? 0) < 0.5 ? `The market is too weak for new buys: ${Math.round((sp.breadth || 0) * 100)}% of stocks are in uptrends and the strategy waits for 50%.` : 'The market index is below its 200-day average, so the strategy is waiting before buying.');
  const build = (st) => {
    renderRot(st.rotation);
    { const off = ['SWING', 'INTRADAY', 'FNO'].filter((k) => (k === 'SWING' ? st.rotation && st.swingPlan?.mode === 'paused' : st.dayTrade?.[k]?.paused) && !st.picks.some((p) => p.kind === k)); for (const k of ['SWING', 'INTRADAY', 'FNO']) heads[k].parentNode.hidden = off.includes(k); heads.DIP.parentNode.hidden = !st.dip; heads.GAP.parentNode.hidden = !st.gap;
      const act = { DIP: st.picks.some((p) => p.kind === 'DIP'), GAP: !!st.gap?.today?.key }; for (const k of ['DIP', 'GAP']) { const s = heads[k].parentNode, up = s.parentNode === views.today && s.compareDocumentPosition(planBox) & 4; if (act[k] ? !up : s.parentNode !== testIn) { if (act[k]) planBox.before(s); else testIn.append(s); } } testBox.hidden = !testIn.children.length || (!st.dip && !st.gap); }
    rows.clear(); for (const [k, label] of SECTIONS) { const h = heads[k], dt = st.dayTrade?.[k]; h.textContent = label; const b = k === 'GAP' ? ['Paper only', 'a'] : k === 'DIP' ? ['Paper first', 'a'] : k === 'SWING' ? (st.swingPlan?.mode === 'experimental' ? [st.swingPlan.label === 'passed strict tests' ? 'Tested' : 'Experimental', 'a'] : st.swingPlan ? ['Paused', 'm'] : null) : dt?.unproven ? ['Unproven, paper only', 'r'] : dt?.rec ? ['Lab-tested', 'a'] : dt?.paused ? ['Paused', 'm'] : null; if (b) h.append(el('span', 'chip ' + b[1], b[0])); }
    for (const [kind] of SECTIONS) {
      const list = secs[kind]; list.textContent = '';
      const picks = st.picks.filter((p) => p.kind === kind);
      if (!picks.length) {
        const dt = st.dayTrade?.[kind], app = st.dayTrade?.lab?.app, sp = st.swingPlan, opt = kind === 'FNO', warm = sp?.lanes?.find((l) => !l.on && l.pass > 0);
        const msg = st.reason === 'NO_DATA' && !dt?.paused ? 'Market data did not load. Check your internet, then reopen the app.'
          : kind === 'GAP' ? gapMsg(st) : kind === 'DIP' ? dipMsg(st) : kind === 'SWING' ? (!sp ? 'Tonight\'s swing plan has not loaded yet. It updates after the market closes.'
            : sp.mode === 'paused' ? (warm ? `${warm.name} passes its tests. It switches on after passing 3 trading days in a row (${warm.pass} so far).${sp.gateOn ? '' : ' ' + gateMsg(sp)}` : 'No swing strategy passes its tests right now, so there is nothing to buy with real money. Paper trades keep running below.')
            : !sp.gateOn ? gateMsg(sp) : 'No new swing setup tonight.')
          : dt?.paused ? (opt ? 'Paused. Option buying did not make money in its own test on prices since 2016.' : `Paused. Over ${st.dayTrade.lab?.days ?? 250} real trading days these picks lost money after costs${app ? ` (${app.trades} trades, ${Math.round(app.win * 100)}% won)` : ''}.`)
          : st.holiday ? 'Market holiday today.'
          : st.feed === 'OFFLINE' ? 'Needs live prices. Tap Connect to sign in to mStock.'
          : st.session === 'PRE' || st.window === 'BEFORE' ? 'Picks lock at 9:30 am.'
          : st.window === 'PASSED' ? 'No picks today. They are only issued from 9:30 to 10:30 am.'
          : st.session === 'CLOSED' ? 'Market closed.' : 'No stock qualifies today.';
        if (!(kind === 'GAP' && st.gap?.today?.key)) list.append(el('p', 'empty', msg)); if (kind === 'GAP') gapExtra(list, st); if (kind === 'SWING') swingExtra(list, st.swingPlan); if (kind === 'DIP') dipExtra(list, st.dip); continue;
      }
      for (const p of picks) {
        const r = el('div', 'row'), sym = el('span', 'sym'); sym.append(el('b', null, p.kind === 'FNO' ? p.name : p.symbol));
        const ltp = el('small', 'ltp', p.ltp == null ? '' : f(p.ltp));
        const q = qtyFor(p.buy, getAmt(), p.lot);
        const left = el('span', 'sl'), line = el('span', 'pline'), pnl = el('span', 'rpnl'); left.append(sym.firstChild);
        const bits = [p.kind === 'FNO' ? `${q / p.lot} lot${q / p.lot > 1 ? 's' : ''} (${q})` : `${q} share${q > 1 ? 's' : ''}`];
        if (p.kind === 'DIP') bits.push(p.waiting ? 'limit order, not bought yet' : 'bought at the limit'); if (p.kind === 'FNO') bits.push('expires ' + expLabel(p.expiry)); if (p.kind === 'SWING' && p.hold) bits.push(p.splitWait ? 'split or bonus, levels update tonight' : p.entered === false ? 'buy at next open' : p.trail ? 'stop rises with price' : `sell by day ${p.hold}`);
        left.append(el('small', 'qty', bits.join(' · '))); line.append(ltp, pnl); sym.append(left, line); paintPnl(pnl, p);
        r.append(sym, cell(p.kind === 'DIP' ? 'Limit' : p.kind === 'FNO' && p.waiting ? 'Buy near' : 'Buy', f(p.buy)), p.target == null ? cell('Exit', p.kind === 'DIP' ? '3 pm' : p.trail ? 'Trailing' : `Day ${p.hold}`, 'tgt') : cell('Target', f(p.target), 'tgt'), cell('Stop', f(p.stop), 'stp'));
        list.append(r); const note = p.kind === 'FNO' ? el('div', 'onote') : null; if (note) { r.append(note); paintNote(note, p, st); } rows.set(p.kind + ':' + p.symbol, { ltp, pnl, note, last: p.ltp });
      }
      if (kind === 'SWING') swingExtra(list, st.swingPlan); if (kind === 'DIP') dipExtra(list, st.dip);
    }
    const un = ['INTRADAY', 'FNO'].filter((k) => st.dayTrade?.[k]?.unproven); offBtn.hidden = !un.length;
  };
  const openPassed = () => { const n = new Date(Date.now() + 19800000); return n.toISOString().slice(0, 10) + (n.getUTCHours() * 60 + n.getUTCMinutes() >= 555); }; // redraw when 9:15 passes
  const renderToday = (st) => {
    const key = st.picks.map((p) => [p.kind, p.symbol, p.buy, p.target, p.stop].join(':')).join('|') + '#' + [st.session, st.window, st.reason, st.feed === 'OFFLINE', st.swingBreadth, JSON.stringify(st.swingPlan), JSON.stringify(st.rotation, (k, v) => (k === 'ltp' ? undefined : v)), getAmt(), openPassed(), JSON.stringify(st.dayTrade), st.holiday, JSON.stringify(st.dip), JSON.stringify(st.gap), st.picks.map(p => [p.entered, p.splitWait, p.waiting]).join('')].join(',');
    night.render(st, planMode() === 'daily'); if (key !== sig) { sig = key; build(st); } renderTop(st);
    if (st.rotation) { const at = new Map([...st.rotation.hold, ...st.rotation.buy, ...(st.rotation.gold ? [st.rotation.gold] : [])].filter((x) => x.ltp != null).map((x) => [x.symbol, x.ltp])); for (const u of rotLive) u(st.rotation, at); }
    const late = st.priceAt && st.session === 'OPEN' && Date.now() - st.priceAt > 15000; stamp.hidden = !late; if (late) { stamp.className = 'stamp r'; stamp.textContent = 'Prices delayed, last update ' + new Date(st.priceAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }); } // the header already says Live
    for (const p of st.picks) {
      const r = rows.get(p.kind + ':' + p.symbol); if (r?.note) paintNote(r.note, p, st); if (!r || p.ltp === r.last) continue;
      r.ltp.textContent = f(p.ltp); paintPnl(r.pnl, p);
      if (p.ltp != null && r.last != null) { const c = p.ltp > r.last ? 'up' : 'down'; r.ltp.classList.remove('up', 'down'); void r.ltp.offsetWidth; r.ltp.classList.add(c); }
      r.last = p.ltp;
    }
  };

  // ---------- History ----------
  const renderHistory = (st) => {
    const v = views.history; v.textContent = '';
    const every = [...st.picks.map((p) => ({ ...p, status: 'OPEN' })), ...st.history].filter((x) => x.day), stopped = (x) => x.kind !== 'DIP' && x.status !== 'OPEN'; // swing, intraday and everyday options no longer run
    const R = rotView(st.rotation), sold = R?.done ?? [], ND = st.night?.plan;
    const dailyDays = () => { const s = el('section', 'sec'), list = el('div', 'list'); s.append(el('h2', null, 'Daily plan, on paper'), list);
      for (const x of ND.days) { const r = el('div', 'hrow'), hh = el('div', 'hh'); hh.append(el('b', null, dayLabel(x.day)), el('b', x.ret >= 0 ? 'g' : 'r', `${sgn(Math.round(getPort() * x.ret))} (${p1(x.ret * 100)})`)); r.append(hh, el('div', 'hlv', [x.held ? `${x.sold} of ${x.held} sold at the open and bought back` : null, x.in.length ? `bought ${x.in.join(', ')}` : null, x.out.length ? `sold for good ${x.out.join(', ')}` : null].filter(Boolean).join(' · '))); list.append(r); } v.append(s); };
    if (ND?.days.length && planMode() === 'daily') dailyDays();
    if (R && !R.waiting && planMode() === 'monthly') { const s = el('section', 'sec'), list = el('div', 'list'); s.append(el('h2', null, 'Sold'), list);
      if (!sold.length) list.append(el('p', 'empty', 'Nothing sold yet.'));
      const per = getPort() * (1 - (R.gold?.w ?? 0)) / R.n;
      for (const x of sold) { const r = el('div', 'hrow'), hh = el('div', 'hh'), n = sharesFor(per, x.entry), c = x.pct >= 0 ? 'g' : 'r', d = (t) => new Date(t + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        hh.append(el('b', null, x.symbol), el('b', c, n ? `${sgn(Math.round(n * x.entry * x.pct))} (${p1(x.pct * 100)})` : p1(x.pct * 100))); r.append(hh, el('div', 'hlv', `${n ? `${n} share${n > 1 ? 's' : ''} · ` : ''}bought ${d(x.in)}${x.entry ? ' at ' + f(x.entry) : ''} · sold ${d(x.out)}${x.exit ? ' at ' + f(x.exit) : ''}`)); list.append(r); }
      v.append(s); }
    const amt = getAmt(), byDays = (all, v) => { const days = new Map(); for (const x of all) { if (!days.has(x.day)) days.set(x.day, []); days.get(x.day).push(x); }
    for (const day of [...days.keys()].sort().reverse()) {
      const s = el('section', 'sec'), h = el('h2', null, dayLabel(day)), sum = days.get(day).map((x) => tradePnl(x, amt)).filter((p) => p && !p.open); s.append(h);
      if (sum.length) { const t = sum.reduce((q, p) => q + p.pnl, 0); h.append(el('span', 'hsum ' + (t >= 0 ? 'g' : 'r'), sgn(t))); }
      const list = el('div', 'list');
      for (const x of days.get(day).sort((a, b) => a.kind.localeCompare(b.kind) || a.symbol.localeCompare(b.symbol))) {
        const r = el('div', 'hrow'), head = el('div', 'hh'), [label, tone] = x.status === 'OPEN' && x.closing ? ['Closing…', 'm'] : x.status === 'SKIPPED' && x.kind === 'FNO' ? ['Not bought', 'm'] : x.kind === 'DIP' && x.status === 'SKIPPED' ? ['Not filled', 'm'] : x.waiting ? ['Waiting', 'm'] : RESULT[x.status] ?? [x.status, 'm'], p = tradePnl(x, amt);
        head.append(el('b', null, x.name || x.symbol), el('span', 'chip ' + (x.status === 'EXPIRED' && p ? (p.pnl >= 0 ? 'g' : 'r') : tone), label)); r.append(head);
        r.append(el('div', 'hlv', `${KIND[x.kind] || x.kind} · buy ${f(x.buy)} · ${x.target == null ? (x.kind === 'DIP' ? 'sell by 3 pm' : 'no target') : 'target ' + f(x.target)} · stop ${f(x.stop)}`));
        if (p) { const q = el('div', 'hp'); q.append(el('span', 'm', `${x.status === 'OPEN' ? 'Now ' + f(x.ltp) : 'Exit ' + f(x.exit)} · ${p.q} ${x.kind === 'FNO' ? 'qty' : p.q === 1 ? 'share' : 'shares'}`), el('b', p.pnl >= 0 ? 'g' : 'r', `${sgn(p.pnl)} (${pct(p.pct)})`)); r.append(q); }
        else if (x.status === 'SKIPPED' && x.why) r.append(el('div', 'hp m', `Not bought: ${x.why}.`));
        else if (x.status === 'UNTRACKED') r.append(el('div', 'hp m', x.why ? `${x.why[0].toUpperCase() + x.why.slice(1)}. The app keeps retrying.` : 'The app was closed at the exit and prices for that day are gone.'));
        list.append(r);
      }
      s.append(list); v.append(s);
    } };
    byDays(every.filter((x) => !stopped(x)), v); if (ND?.days.length && planMode() !== 'daily') dailyDays();
    const old = every.filter(stopped); if (old.length) { const d = el('details', 'fold'), i = el('div', 'in'); d.open = oldHist; d.addEventListener('toggle', () => { oldHist = d.open; }); d.append(el('summary', null, `Stopped strategies (${old.length})`), i); byDays(old, i); v.append(d); }
  };

  // ---------- P/L ----------
  let oldOpen = false, oldHist = false;
  const renderPnl = (st) => {
    if (document.activeElement?.closest?.('.amt')) return; // do not rebuild (and close the keyboard) while the amount is being typed
    const v = views.pnl; v.textContent = '';
    const amt = getAmt(), old = summarize(st.history, [], amt, ['SWING', 'INTRADAY', 'FNO']), dp = summarize(st.history, st.picks, amt, ['DIP']), rot = rotView(st.rotation), nd = st.night?.plan, gp = st.gap?.plan, daily = planMode() === 'daily' && nd;
    const run = (P, days, waits) => (!P || waits ? null : { rs: sgn(Math.round(getPort() * P.ret)), pct: p1(P.ret * 100), up: P.ret >= 0, days, idx: p1(P.idxRet * 100), day: P.day });
    const M = run(rot, rot?.days, rot?.waiting || !rot?.hold.length), D = run(nd, nd?.total, nd?.waiting), main = daily ? D : M;
    { const c = el('div', 'card hero'); c.append(el('span', null, daily ? 'Daily plan, on paper' : 'Monthly plan, on paper')); if (main) c.append(el('b', main.up ? 'g' : 'r', `${main.rs}`), el('small', null, `${main.pct} in ${main.days} trading day${main.days === 1 ? '' : 's'}, to ${dayLabel(main.day)}. Nifty 500: ${main.idx}.`)); else c.append(el('small', null, 'No result yet. It appears after the first trading day.')); v.append(c); }
    const sec = el('section', 'sec'), list = el('div', 'list'), line = (name, val, sub, cls) => { const w = el('div', 'prow'), l = el('div'), q = el('div', 'pr'); l.append(el('b', null, name), el('small', null, sub)); q.append(el('b', cls, val)); w.append(l, q); list.append(w); };
    sec.append(el('h2', null, 'Paper tests'), list); const other = daily ? M : D, on = daily ? 'Monthly plan' : 'Daily plan';
    if (other) line(on, other.rs, `${other.pct}, ${other.days} day${other.days === 1 ? '' : 's'}`, other.up ? 'g' : 'r'); else if (nd) line(on, '', `Starts ${dayLabel(nextSession(nd, Date.now(), st.holiday))}`);
    if (st.dip) line('Big-drop days', dp.n ? sgn(dp.realised) : '', dp.n ? `${dp.n} trade${dp.n === 1 ? '' : 's'}, ${dp.wins} won` : 'No trade yet', dp.realised >= 0 ? 'g' : 'r'); if (gp) line('Nifty gap option', gp.fwd?.n ? sgn(gp.fwd.rs) : '', gp.fwd?.n ? `${gp.fwd.n} trade${gp.fwd.n === 1 ? '' : 's'} with one lot, ${gp.fwd.win} won` : 'No trade yet', (gp.fwd?.rs ?? 0) >= 0 ? 'g' : 'r'); if (list.children.length) v.append(sec);
    if (old.n) { const d = el('details', 'fold'), i = el('div', 'in'); d.open = oldOpen; d.addEventListener('toggle', () => { oldOpen = d.open; }); d.append(el('summary', null, 'Stopped strategies'), i); const L = el('div', 'list');
      for (const [k, n] of [['swing', 'Swing'], ['intraday', 'Intraday'], ['fno', 'Options']]) if (old[k].n) { const r = el('div', 'drow'); r.append(el('span', null, n), el('span', 'm', `${old[k].wins} of ${old[k].n} won`), el('b', old[k].pnl >= 0 ? 'g' : 'r', sgn(old[k].pnl))); L.append(r); } i.append(L);
      const set = el('div', 'amt inl'), inp = el('input'); set.append(el('span', null, 'Amount per trade'), inp); inp.type = 'number'; inp.setAttribute('aria-label', 'Amount per trade in rupees'); inp.inputMode = 'numeric'; inp.min = '500'; inp.step = '500'; inp.value = String(amt); inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
      inp.onchange = () => { inp.blur(); const n = Math.max(500, Math.round(+inp.value || 10000)); try { localStorage.setItem(AMT, String(n)); } catch {} otherSig = null; otherBase = null; sig = null; render(last); }; i.append(set); v.append(d); }
    v.append(el('p', 'note', 'Paper results of the app, not orders in your mStock account. Charges are estimated.'));
  };

  let otherSig = null, otherBase = null, otherAt = 0;
  function render(st) {
    st = { ...st, history: st.history ?? [] }; last = st;
    dot.className = 'dot ' + String(st.feed).toLowerCase(); dot.title = st.feed; dot.setAttribute('aria-label', 'Feed ' + st.feed);
    connLabel.textContent = st.holiday ? 'Holiday' : st.feed === 'OFFLINE' ? 'Connect' : st.feed === 'DELAYED' ? 'Delayed' : st.feed === 'READY' ? 'Ready' : 'Live';
    if (tab === 'today') return renderToday(st);
    // History/P-L: redraw when the trade set or any live price behind an open position changes
    const k = tab + '#' + st.history.length + '#' + st.history.map((h) => h.status[0] + (h.tries ?? '')).join('') + '#' + st.picks.map((p) => p.symbol + p.buy + ':' + p.ltp).join('|');
    const k2 = k + (st.rotation?.day ?? '') + (st.night?.plan?.day ?? '') + planMode() + getPort(); if (k2 === otherSig) return; const base = k.replace(/:[\d.]+(?=\||$)/g, ''); if (base === otherBase && Date.now() - otherAt < 4000) return; otherBase = base; otherAt = Date.now(); otherSig = k2; // price-only changes redraw these lists at most every 4 s, so taps are not lost
    (tab === 'history' ? renderHistory : renderPnl)(st);
  }
  show('today');
  render(engine.getState()); setInterval(() => { if (!document.hidden) render(engine.getState()); }, 5000); // keeps the status and time honest even if an update is late
  return engine.onUpdate(render);
}
