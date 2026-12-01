const SECTIONS = [['INTRADAY', 'Intraday'], ['SWING', 'Swing']];
const f = (n) => (n == null ? '—' : n.toFixed(2));
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export function mountUI(root, engine, opts = {}) {
  root.textContent = '';
  const head = el('header', 'top');
  head.append(el('h1', null, 'SwingEdge Pro'));
  const dot = el('span', 'dot');
  dot.setAttribute('role', 'status');
  const conn = el('button', 'conn'); conn.type = 'button';
  const connLabel = el('span', null, 'Connect');
  conn.append(connLabel, dot);
  conn.addEventListener('click', () => opts.onConnect && opts.onConnect());
  head.append(conn);
  root.append(head);

  const secs = {};
  for (const [kind, label] of SECTIONS) {
    const s = el('section', 'sec');
    s.append(el('h2', null, label));
    const list = el('div', 'list');
    s.append(list);
    root.append(s);
    secs[kind] = list;
  }

  const rows = new Map(); // key -> {ltpEl, last}
  let sig = null;

  const build = (st) => {
    rows.clear();
    for (const [kind] of SECTIONS) {
      const list = secs[kind];
      list.textContent = '';
      const picks = st.picks.filter((p) => p.kind === kind);
      if (!picks.length) {
        const msg = st.reason === 'NO_DATA' ? 'No market data loaded. Connect to the internet and reopen.'
          : kind === 'INTRADAY' && st.feed === 'OFFLINE' ? 'Intraday needs a live feed. Tap Connect to add your API key.'
          : kind === 'INTRADAY' && st.session === 'PRE' ? 'Intraday picks lock at 09:30 IST'
          : kind === 'INTRADAY' && st.window === 'PASSED' ? 'Intraday picks are issued 09:30–10:30 IST'
          : kind === 'INTRADAY' && st.session === 'CLOSED' ? 'Market closed'
          : 'No qualifying setups today';
        list.append(el('p', 'empty', msg));
        continue;
      }
      const hdr = el('div', 'row hdr');
      for (const t of ['Stock', 'Buy', 'Target', 'Stop']) hdr.append(el('span', null, t));
      list.append(hdr);
      for (const p of picks) {
        const r = el('div', 'row');
        const sym = el('span', 'sym');
        sym.append(el('b', null, p.symbol));
        const ltp = el('small', 'ltp', f(p.ltp));
        sym.append(ltp);
        r.append(sym, el('span', null, f(p.buy)), el('span', 'tgt', f(p.target)), el('span', 'stp', f(p.stop)));
        list.append(r);
        rows.set(p.kind + ':' + p.symbol, { ltp, last: p.ltp });
      }
    }
  };

  const render = (st) => {
    // Rebuild when anything that is NOT a per-tick price changes: the pick set, its levels (a re-anchor moves them), or the context behind an empty-state message.
    const key = st.picks.map((p) => [p.kind, p.symbol, p.buy, p.target, p.stop].join(':')).join('|') + '#' + [st.session, st.window, st.reason, st.feed === 'OFFLINE'].join(',');
    if (key !== sig) { sig = key; build(st); }
    dot.className = 'dot ' + String(st.feed).toLowerCase();
    dot.title = st.feed;
    connLabel.textContent = st.feed === 'OFFLINE' ? 'Connect' : st.feed === 'DELAYED' ? 'Delayed' : 'Live';
    dot.setAttribute('aria-label', 'Feed ' + st.feed);
    for (const p of st.picks) {
      const r = rows.get(p.kind + ':' + p.symbol);
      if (!r || p.ltp === r.last) continue;
      r.ltp.textContent = f(p.ltp);
      if (p.ltp != null && r.last != null) {
        const c = p.ltp > r.last ? 'up' : 'down';
        r.ltp.classList.remove('up', 'down');
        void r.ltp.offsetWidth;
        r.ltp.classList.add(c);
      }
      r.last = p.ltp;
    }
  };

  render(engine.getState());
  return engine.onUpdate(render);
}
