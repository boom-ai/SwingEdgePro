// Parser for NSE sec_bhavdata_full CSV (public daily archive: prices + delivery %). Pure function, unit-tested on a sample.
export function parseBhav(csv) {
  const lines = csv.trim().split(/\r?\n/), head = lines[0].split(',').map(s => s.trim().toUpperCase()), ix = k => head.indexOf(k), out = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',').map(s => s.trim()); const series = c[ix('SERIES')]; if (series !== 'EQ' && series !== 'BE') continue;
    const num = k => { const v = parseFloat(c[ix(k)]); return Number.isFinite(v) ? v : NaN; };
    out.push({ symbol: c[ix('SYMBOL')], o: num('OPEN_PRICE'), h: num('HIGH_PRICE'), l: num('LOW_PRICE'), c: num('CLOSE_PRICE'), v: num('TTL_TRD_QNTY'), turnover: num('TURNOVER_LACS') * 1e5, deliv: num('DELIV_PER'), series });
  }
  return out.filter(r => r.c > 0 && r.h >= r.l);
}
