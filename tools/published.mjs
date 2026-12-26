// The lists as the app showed them (state/published.json). The paper records buy exactly these names: the price history can still be corrected later, but a list that people have seen must not change once the result is known.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
// S: stocks from prepare() after indexDates(). renames: [[old name, new name, date]].
export function lists(kind, S, { file = 'state/published.json', renames = [] } = {}) {
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, P = all[kind] ??= {}, k0 = new Map(S.map((s, k) => [s.symbol, k])), now = s => { for (let i = 0; i < 5 && !k0.has(s); i++) { const r = renames.find(x => x[0] === s); if (!r) break; s = r[1]; } return k0.get(s); };
  return {
    // Ranking of a review day with the published names first, in their published order.
    apply(day, d, R) {
      const L = P[day]; if (!L) return R; const by = new Map(R.map(r => [r.k, r])), top = [];
      for (const [name, no] of L) { const k = now(name); if (k == null) continue; const p = S[k].at[d]; if (p < 0) continue; const { no: _, ...r } = by.get(k) ?? { k, p, to: med(S[k].bars.slice(Math.max(0, p - 62), p + 1).map(b => b.c * b.v)), score: 0 }; top.push(no ? { ...r, no: true } : r); }
      const seen = new Set(top.map(r => r.k)); return [...top, ...R.filter(r => !seen.has(r.k))];
    },
    // Every evening. While the review day is the last day with prices nothing has been bought from the list, so it may still change; after that it is fixed.
    save(day, last, R, n) { if (P[day] && day !== last) return false; P[day] = R.slice(0, n).map(r => (r.no ? [S[r.k].symbol, 1] : [S[r.k].symbol])); writeFileSync(file, JSON.stringify(all)); return true; }
  };
}
