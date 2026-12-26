// Parser for NSE sec_bhavdata_full CSV (public daily archive: prices + delivery %). Pure function, unit-tested on a sample.
// The session a file really belongs to. NSE's archive answers a holiday's date with the previous session's file, so the name in the address cannot be trusted.
export function bhavDate(csv) {
  const lines = csv.trim().split(/\r?\n/), i = lines[0].split(',').map(s => s.trim().toUpperCase()).indexOf('DATE1'), m = i < 0 || !lines[1] ? null : /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec((lines[1].split(',')[i] ?? '').trim()); if (!m) return null;
  const k = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()) + 1; return k ? `${m[3]}-${String(k).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
export function parseBhav(csv) {
  const lines = csv.trim().split(/\r?\n/), head = lines[0].split(',').map(s => s.trim().toUpperCase()), ix = k => head.indexOf(k), out = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',').map(s => s.trim()); const series = c[ix('SERIES')]; if (series !== 'EQ' && series !== 'BE') continue;
    const num = k => { const v = parseFloat(c[ix(k)]); return Number.isFinite(v) ? v : NaN; };
    out.push({ symbol: c[ix('SYMBOL')], o: num('OPEN_PRICE'), h: num('HIGH_PRICE'), l: num('LOW_PRICE'), c: num('CLOSE_PRICE'), v: num('TTL_TRD_QNTY'), turnover: num('TURNOVER_LACS') * 1e5, deliv: num('DELIV_PER'), series });
  }
  return out.filter(r => r.c > 0 && r.h >= r.l);
}
