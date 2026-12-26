// "Daily plan" on the Today screen: the overnight strategy (engine/night.js) as a list of things to do at each time of day.
import { sharesFor } from './pnl.js'; import { isHoliday } from '../engine/index.js';
// New key on 26 Dec 2026: the 20-year test made the Monthly plan the default for everyone.
const PLAN = 'sep.plan2'; export const planMode = () => { try { return localStorage.getItem(PLAN) === 'daily' ? 'daily' : 'monthly'; } catch { return 'monthly'; } }; export const setPlan = (v) => { try { localStorage.setItem(PLAN, v); } catch {} };
const ist = (t) => { const d = new Date(t + 19800000); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes(), wd: d.getUTCDay() }; }, off = (t) => { const { wd } = ist(t); return wd === 0 || wd === 6 || isHoliday(t); };
// prep: orders for the coming session. open: after the opening auction. buy: closing window. done: waiting for the nightly update.
export function phaseOf(plan, t, holiday) { const { date, min } = ist(t); if (off(t) || holiday || plan.day >= date) return 'prep'; return min < 555 ? 'prep' : min < 915 ? 'open' : min < 930 ? 'buy' : 'done'; }
export function nextSession(plan, t, holiday) { let d = t; if (off(t) || holiday || plan.day >= ist(t).date || ist(t).min >= 930) { do d += 864e5; while (off(d)); } return ist(d).date; }
export const prevSession = (t) => { let d = t; do d -= 864e5; while (off(d)); return ist(d).date; };
// What happened to each share in this morning's auction.
export function morning(plan, opens) {
  const out = { sold: [], kept: [], unclear: [], missing: [] }; for (const h of plan.hold) { if (h.fresh || h.back) continue; const o = opens?.[h.symbol], x = { ...h, open: o?.[0] }; if (!o) out.missing.push(x); else if (o[1] > 0 && Math.abs(o[1] / h.last - 1) > 0.005 && Math.abs(o[1] / o[0] - 1) > 1e-6) out.unclear.push(x); // mStock's own previous close differs: split, bonus or late data
    else if (plan.out.includes(h.symbol) || o[0] >= h.last - 1e-9) out.sold.push({ ...x, leaving: plan.out.includes(h.symbol) }); else out.kept.push(x); } return out;
}
export const planShares = (h, port) => sharesFor(port * h.w, h.entry ?? h.last);
export function dayMoney(plan, m, ltp, port) { let v = 0; for (const h of m.sold) v += planShares(h, port) * (h.open - h.last); for (const h of [...m.kept, ...plan.hold.filter((h) => h.fresh)]) v += planShares(h, port) * ((ltp[h.symbol] ?? h.last) - h.last); return v; }

export function makeNight({ el, f, inr, sgn, p1, dm, dayLabel, getPort, portInput, howTo }) {
  const sec = el('section', 'sec'), h2 = el('h2', null, 'What to do'), list = el('div', 'list'); sec.append(h2, list); let sig = null, why = false, live = [];
  const step = (time, title, text, now) => { const s = el('div', 'step' + (now ? ' now' : '')); s.append(el('b', 'st', time), el('b', null, title)); if (text) s.append(el('p', null, text)); list.append(s); return s; };
  const row = (sym, sub, val, cls, small) => { const w = el('div', 'prow'), l = el('div'), q = el('div', 'pr'), a = el('small', null, sub), b = el('b', cls, val), c = el('small', null, small ?? ''); l.append(el('b', null, sym), a); q.append(b, c); w.append(l, q); list.append(w); return { sub: a, val: b, small: c }; };
  const sh = (n) => `${n.toLocaleString('en-IN')} share${n === 1 ? '' : 's'}`, big = 'Skip it: one share is too big for this portfolio size';
  function build(st, t) {
    const P = st.night.plan, port = getPort(), ph = phaseOf(P, t, st.holiday), date = nextSession(P, t, st.holiday), today = ist(t).date === date && ph !== 'done', when = today ? 'Today' : dayLabel(date), m = morning(P, st.night.opens), ltp = st.night.ltp ?? {}; list.textContent = ''; live = [];
    h2.textContent = 'What to do'; h2.append(el('span', 'chip a', 'Paper only'));
    const cmp = el('div', 'cmp'), box = (k) => { const b = el('div'), v = el('b'); b.append(el('small', null, k), v); cmp.append(b); return v; };
    const buyRows = (rows) => { for (const x of rows) { const n = planShares(x, port), r = row(x.symbol, n ? `${sh(n)}, about ${inr(n * (ltp[x.symbol] ?? x.last))}` : big, 'Buy', 'g', f(ltp[x.symbol] ?? x.last)); live.push((L) => { if (L[x.symbol] != null) r.small.textContent = f(L[x.symbol]); }); } };
    if (P.waiting) {
      list.append(el('p', 'say', ph === 'done' ? 'First purchase made on paper at today\'s close. Tomorrow you hold. Morning sales start the day after, once the shares are in your account.' : 'Hold strong shares overnight, sell them at the open and buy them back at the close. Start by buying these:'));
      if (ph !== 'done') { step(`${when}, 3:20 to 3:25 pm`, `Buy these ${P.in.length}`, 'Market orders, Delivery (CNC). Prepare them before in one mStock basket (Menu, Tools, Basket order) and send all at once.', ph === 'buy'); buyRows(P.in); }
    } else {
      const total = () => { const L = st.night.ltp ?? {}, d = ph === 'prep' ? 0 : dayMoney(P, m, L, port); return [port * P.ret + d, d]; }, a = box(`Since ${dm(P.first ?? P.start)}`), b = box(ph === 'prep' ? 'Nifty 500' : ph === 'done' ? 'Today' : 'Today so far'); list.append(cmp);
      const paint = () => { const [v, d] = total(); a.textContent = `${sgn(Math.round(v))} (${p1(v / port * 100)})`; a.className = v >= 0 ? 'g' : 'r'; if (ph === 'prep') { b.textContent = p1(P.idxRet * 100); b.className = P.idxRet >= 0 ? 'g' : 'r'; } else { b.textContent = m.sold.length + m.kept.length || P.hold.some((h) => h.fresh) ? sgn(Math.round(d)) : '…'; b.className = d >= 0 ? 'g' : 'r'; } }; paint(); live.push(paint);
      const act = P.hold.filter((h) => !h.fresh && !h.back), stay = act.filter((h) => !P.out.includes(h.symbol)), go = act.filter((h) => P.out.includes(h.symbol)), fresh = P.hold.filter((h) => h.fresh && !h.back), back = P.hold.filter((h) => h.back);
      if (ph === 'prep') {
        if (stay.length) { step(`${when}, 9:00 to 9:05 am`, `Sell ${stay.length}: limit orders at yesterday's close`, 'Delivery (CNC). Each one sells only if it opens at or above its price. You can also place them the evening before as after-market orders (AMO).'); for (const h of stay) { const n = planShares(h, port); row(h.symbol, n ? sh(n) : big, n ? f(h.last) : '', 'lim', n ? 'limit' : ''); } }
        if (go.length) { step(`${when}, 9:00 to 9:05 am`, `Sell ${go.length} for good`, 'Market orders. They have left the list.'); for (const h of go) { const n = planShares(h, port); row(h.symbol, n ? sh(n) : big, n ? 'Market' : '', 'r'); } }
        if (stay.length) step('9:12 am', 'Cancel what did not sell', 'Those shares opened lower. Keep them today.');
        if (fresh.length) step(when, `Keep ${fresh.map((h) => h.symbol).join(', ')}`, 'Just bought, so not in your account yet. Morning sales start the day after.');
        if (stay.length) step('3:20 to 3:25 pm', 'Buy back what sold', 'The same number of shares, market orders. The app shows the list after 9:15 am.');
        if (P.in.length || back.length) { step(`${when}, 3:20 to 3:25 pm`, `${stay.length ? 'Also buy' : 'Buy'} ${P.in.length + back.length}`, 'Market orders, Delivery (CNC).'); buyRows([...back, ...P.in]); }
        if (P.day < prevSession(Date.parse(date + 'T06:00:00Z'))) list.append(el('p', 'say r', `These prices are from ${dayLabel(P.day)}. If the market was open after that, use yesterday's closing price from mStock instead.`));
      } else if (ph === 'done') { list.append(el('p', 'say', m.sold.length ? `${m.sold.length} sold at the open and bought back at the close on paper, ${m.kept.length} kept. Tomorrow's orders appear after tonight's update.` : 'Tomorrow\'s orders appear after tonight\'s update.')); }
      else {
        const re = m.sold.filter((h) => !h.leaving), n0 = re.length + P.in.length + back.length;
        if (ph === 'buy' && n0) { step('Now, until 3:25 pm', `Buy ${n0} at market`, 'Shares with options trade in a closing auction: market orders are taken from 3:20 to 3:25.', true); for (const h of re) { const n = planShares(h, port), r = row(h.symbol, n ? `${sh(n)}, sold at ${f(h.open)}` : big, 'Buy back', 'g', f(ltp[h.symbol])); live.push((L) => { r.small.textContent = f(L[h.symbol]); }); } buyRows([...back, ...P.in]); }
        else {
          if (m.missing.length && !m.sold.length && !m.kept.length) list.append(el('p', 'say', st.feed === 'OFFLINE' ? 'Tap Connect to sign in to mStock. The app needs opening prices to show what sold.' : 'Getting this morning\'s opening prices…'));
          if (m.sold.length) { step('Sold at the open', `${m.sold.length} of ${act.length}`, re.length ? 'Buy these back between 3:20 and 3:25 pm.' : null); for (const h of m.sold) { const n = planShares(h, port), r = row(h.symbol, n ? `${sh(n)} at ${f(h.open)}` : big, '', null, ''); const pr = (L) => { const p = L[h.symbol], v = p != null && n ? Math.round(n * (h.open - p)) : null; r.val.textContent = h.leaving ? 'Sold for good' : v == null ? '' : `${inr(Math.abs(v))} ${v >= 0 ? 'cheaper' : 'dearer'}`; r.val.className = h.leaving ? 'm' : v >= 0 ? 'g' : 'r'; r.small.textContent = p == null ? '' : `now ${f(p)}`; }; pr(ltp); live.push(pr); } }
          const kept = [...m.kept, ...fresh]; if (kept.length) { step('Kept today', `${kept.length} of ${act.length + fresh.length}`, m.kept.length ? 'They opened below yesterday\'s close. Cancel their sell orders if still waiting.' : null); for (const h of kept) { const n = planShares(h, port), r = row(h.symbol, n ? sh(n) + (h.fresh ? ', just bought' : '') : big, '', null, ''); const pr = (L) => { const p = L[h.symbol], v = p != null && n ? Math.round(n * (p - h.last)) : null; r.val.textContent = v == null ? '' : sgn(v); r.val.className = v >= 0 ? 'g' : 'r'; r.small.textContent = p == null ? '' : `now ${f(p)}`; }; pr(ltp); live.push(pr); } }
          if (P.in.length || back.length) { step('3:20 to 3:25 pm', `Also buy ${P.in.length + back.length}`, 'Market orders, Delivery (CNC).'); buyRows([...back, ...P.in]); }
        }
        if (m.unclear.length) list.append(el('p', 'say', `Leave ${m.unclear.map((h) => h.symbol).join(', ')} alone today: the previous close in mStock differs from last night's data, usually because of a split or bonus.`));
      }
    }
    list.append(portInput(), howTo('daily'));
    const d = el('details', 'why'); d.open = why; d.addEventListener('toggle', () => { why = d.open; }); d.append(el('summary', null, 'Test results and rules')); const T = P.test ?? [], F = P.facts ?? {}, pc = (x) => Math.round(Math.abs(x) * 100) + '%';
    if (T.length) { const t = el('table', 'lab in'), tr = (a, tag) => { const w = el('tr'); for (const c of a) w.append(el(tag || 'td', null, c)); return w; }; t.append(tr(['At likely prices, before tax', 'This', 'Nifty 500'], 'th')); for (const x of T) t.append(tr([/only/.test(x.name) ? x.name.replace(' only', '') : `${x.name}, per year`, p1(x.cagr * 100), p1(x.idx * 100)]), tr(['Worst fall', '−' + pc(x.dd), '−' + pc(x.idxDd)])); d.append(t); }
    for (const x of ['Why it works: shares have risen on average between the close and the next open, and slipped during the day when they opened higher. This keeps the first part and steps around the second.',
      'Sell only in the opening auction, before 9:05 am. In testing, getting half of the opening jump instead of all of it removed almost all the profit.', 'Use it only if mStock charges you no brokerage on these orders. A flat fee per order would eat most of the profit on a small portfolio. Try one share for a day first and check the contract note.',
      ...(F.ideal != null ? [`Do not use real money on this yet. The table assumes each order gets a price 0.05% worse than the official one. At perfect prices it made ${pc(F.ideal)} a year since 2022, but at 0.1% worse it made ${pc(F.worse)}, and since 2025 nothing. The paper record cannot show what prices you would really get.`, 'The gain from selling in the morning has shrunk: about 0.4% a sale in 2024, 0.04% in 2026, less than it costs.', `The worst month lost ${pc(F.worstMonth)}. A share can fall sharply overnight, and there is no stop.`] : []),
      `List: ${P.n} of the 300 most-traded shares, strongest in trend and overnight moves, reviewed every 21 trading days. A share that fell 15% or more in a week is not bought. ${Math.round(P.invest * 100)}% goes into shares. ${Math.round((1 - P.invest) * 100)}% stays in cash, because mStock lets you spend only 80% of a sale on the same day.`, 'After-market orders are taken from about 4 pm to 8:45 am. The first time, check after 9:10 am that they sold at the opening price. A basket holds up to 20 orders and stays saved for the next day.', 'mStock may ask for a CDSL TPIN before each sale. Setting up DDPI once removes that step. Profit from selling and buying back on the same day is taxed as business income.']) d.append(el('p', 'say', x)); list.append(d);
  }
  return { sec, reset() { sig = null; }, render(st, show) {
    const N = st.night; sec.hidden = !show || !N?.plan; if (sec.hidden || document.activeElement?.closest?.('.port')) return; const t = st.now ?? Date.now(), k = [phaseOf(N.plan, t, st.holiday), ist(t).date, N.plan.day, getPort(), JSON.stringify(N.opens ?? null), st.holiday, st.feed === 'OFFLINE', N.plan.test?.length].join('|');
    if (k !== sig) { sig = k; build(st, t); } else { for (const u of live) u(N.ltp ?? {}, st); }
  } };
}
