// Nifty gap option: when the Nifty future opens 0.4% or more away from its last close, buy the at-the-money option in that direction and sell it at the end of the day.
// The only one of nine daily F&O ideas with a gain on real option prices since 2016 (tools/fodaytest.mjs). It failed one of six follow-up checks, so it runs on paper only.
import { parseExpiry } from './fno.js';
export const GAP = { min: 0.004, from: 556, late: 570, exit: 920, worse: 1.03 };
export const gapSide = (open, prev) => { const g = open > 0 && prev > 0 ? open / prev - 1 : null; return g == null || Math.abs(g) > 0.1 ? null : { g, side: Math.abs(g) < GAP.min ? null : g > 0 ? 'CE' : 'PE' }; };
export function niftyFuture(csv, now) { // nearest Nifty future in mStock's instrument list
  const L = csv.split(/\r?\n/), h = L[0].split(',').map(x => x.trim().toLowerCase().replace(/"/g, '')), [t, e] = ['tradingsymbol', 'expiry'].map(k => h.indexOf(k)); let b = null;
  for (let i = 1; i < L.length; i++) { if (!L[i].includes('NIFTY')) continue; const c = L[i].split(',').map(x => x.trim().replace(/^"|"$/g, '')), s = (c[t] || '').toUpperCase(); if (!/^NIFTY[\d-].*FUT$/.test(s)) continue; const x = parseExpiry(c[e]); if (x > now && (!b || x < b.x)) b = { s: c[t], x }; } return b?.s ?? null;
}
// Pairs to look at: the five strikes around the level, nearest expiry that is not today.
export function gapPairs(chain, level, now) { const L = (chain ?? []).filter(o => o.expiry - now > 12 * 36e5), exp = Math.min(...L.map(o => o.expiry)), same = L.filter(o => o.expiry === exp), ks = [...new Set(same.map(o => o.strike))].sort((a, b) => Math.abs(a - level) - Math.abs(b - level)).slice(0, 5); return ks.map(k => ({ k, CE: same.find(o => o.strike === k && o.type === 'CE'), PE: same.find(o => o.strike === k && o.type === 'PE') })).filter(p => p.CE && p.PE); }
export const pickPair = (pairs, px) => pairs.map(p => ({ ...p, c: px(p.CE.ts), q: px(p.PE.ts) })).filter(p => p.c > 0 && p.q > 0).sort((a, b) => Math.abs(a.c - a.q) - Math.abs(b.c - b.q))[0] ?? null;
