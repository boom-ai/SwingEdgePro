"""Independent check of the two plans, written from the rules in words (not from the project's JS).
usage: python3 tools/check20.py OUT.txt HISTORY REF [ALL20 ALL20REF]     needs numpy only

DAILY PLAN   every 21 sessions, after the close: of the 300 most traded shares (median of 63 days' price x volume, price Rs 20 or more, a year of history)
             score = z(momentum) + z(average move from close to next open over a year), hold the best 10, keep what is still in the best 20, 80% of the money.
             Each morning a limit sale at yesterday's close: sold at the open when the open is at or above it. Bought back at the same day's close.
MONTHLY PLAN score = z(6-month return / volatility) + z(12-month return / volatility), both without the latest month; best 15, keep while in the best 30,
             orders at the next open; 70% shares and 30% gold, reset every 21 sessions.
z = distance from the group's mean in standard deviations, limited to +-3.
"""
import sys, gzip, json, re, time, datetime as dt
from array import array
import numpy as np

T00 = time.time(); OUTF = open(sys.argv[1], 'w'); NaN = float('nan')
def say(*a):
    s = ' '.join(str(x) for x in a); print(s, flush=True); OUTF.write(s + '\n'); OUTF.flush()
def pct(x): return f'{100 * x:.1f}'
src = sys.argv[2:]; ordn = lambda s: dt.date.fromisoformat(s).toordinal()

# ---------------------------------------------------------------- reading: one day at a time, straight into number arrays
def days_of(path):
    txt = gzip.open(path, 'rt', encoding='utf-8').read(); dec = json.JSONDecoder()
    i = txt.index('{', txt.index('"days"') + 6) + 1; head = re.compile(r'[\s,]*"(\d{4}-\d\d-\d\d)"\s*:\s*')
    while True:
        m = head.match(txt, i)
        if not m: return
        rows, i = dec.raw_decode(txt, m.end()); yield m.group(1), rows
ids, names, DAY = {}, [], {}
def take(path, over):
    for d, rows in days_of(path):
        if d in DAY and not over: continue
        k = np.empty(len(rows), np.int32)
        for j, r in enumerate(rows):
            s = r[0]; q = ids.get(s)
            if q is None: q = ids[s] = len(names); names.append(s)
            k[j] = q
        DAY[d] = (k, np.array([[NaN if v is None else v for v in r[1:6]] + [NaN if len(r) < 8 or r[7] is None else r[7]] for r in rows], float).reshape(-1, 6))
if len(src) > 2: take(src[2], True)
take(src[0], True)
refs = [json.load(gzip.open(p, 'rt')) for p in (src[1::2])]; REF = {'ca': [], 'renames': [], 'etf': set(), 'index': {}, 'prev': refs[0].get('prev') or {}}
for r in refs:
    REF['ca'] += r.get('ca') or []; REF['renames'] += r.get('renames') or []; REF['etf'] |= set(r.get('etf') or []); REF['index'] = {**(r.get('index') or {}), **REF['index']}
say(f'read {len(DAY)} days, {len(names)} symbols, {time.time() - T00:.0f}s')

# ---------------------------------------------------------------- copied days: most shares show the very same volume and close as in one of the last three real days
gone, kept = [], []
for d in sorted(DAY):
    k, v = DAY[d]; bad = False
    for e in kept[-3:]:
        k2, v2 = DAY[e]; _, a, b = np.intersect1d(k, k2, return_indices=True)
        live = v[a, 4] > 500; n = live.sum()
        if n > 20 and np.mean((v[a, 4] == v2[b, 4])[live] & (v[a, 3] == v2[b, 3])[live]) > 0.3: bad = True; break
    if bad or len(k) < 100: gone.append(d); del DAY[d]
    else: kept.append(d)
days = kept; N = len(days); D = np.array([ordn(d) for d in days]); yr = np.array([int(d[:4]) for d in days])
say('days that were copies or empty, removed:', len(gone), ' '.join(gone) if len(gone) < 80 else '', dict(zip(*np.unique([g[:4] for g in gone], return_counts=True))) if gone else '')
value = np.array([np.nansum(DAY[d][1][:, 3] * DAY[d][1][:, 4]) for d in days])
short = np.array([value[i] < 0.35 * np.median(value[max(0, i - 10):i + 11]) for i in range(N)]); say('short (evening) sessions:', ' '.join(days[i] for i in np.flatnonzero(short)))

sid = np.concatenate([DAY[d][0] for d in days]); did = np.repeat(np.arange(N, dtype=np.int32), [len(DAY[d][0]) for d in days]); X = np.concatenate([DAY[d][1] for d in days]); DAY.clear()
good = (X[:, :4] > 0).all(1); sid, did, X = sid[good], did[good], X[good]
o_ = np.lexsort((X[:, 4], did, sid)); sid, did, X = sid[o_], did[o_], X[o_]; last = np.r_[(sid[1:] != sid[:-1]) | (did[1:] != did[:-1]), True]; sid, did, X = sid[last], did[last], X[last]  # two series on one day: the busier one
cut = np.searchsorted(sid, np.arange(len(names) + 1)); part = {k: (did[cut[k]:cut[k + 1]], X[cut[k]:cut[k + 1]]) for k in range(len(names)) if cut[k + 1] > cut[k]}

# ---------------------------------------------------------------- renames: the old name must end before the new one starts
MON = {m: i + 1 for i, m in enumerate('JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split())}
def nse(s):
    m = re.match(r'(\d+)-(\w{3})-(\d{4})$', s.strip()); return dt.date(int(m[3]), MON[m[2].upper()], int(m[1])).toordinal() if m and m[2].upper() in MON else None
aka = {k: [names[k]] for k in part}; nren = 0
for old, new, when in sorted({tuple(r[:3]) for r in REF['renames'] if nse(r[2])}, key=lambda r: nse(r[2])):
    a, b = ids.get(old), ids.get(new)
    if a not in part or b not in part or a == b: continue
    pa, pb = part[a], part[b]; e, s = D[pa[0][-1]], D[pb[0][0]]
    if e < s and s - e < 45 and abs(s - nse(when)) < 45: part[b] = (np.r_[pa[0], pb[0]], np.r_[pa[1], pb[1]]); aka[b] = aka[a] + aka[b]; del part[a]; nren += 1
FUND = re.compile(r'BEES|ETF|^LIQUID|^GOLD(?!IAM|ENT|TECH|STAR)|GOLD$|^SILVER(?!TUC|LINE)|SILVER$|^NIFTY|^SENSEX|^MON100|^MOM\d|^N100$|^HNGSNG|^MAFANG|^BSLNIFTY|^QNIFTY|^BANKNIFTY|CASE$|NIF(TY)?\d*$|^NV20|^JUNIOR|^PSUBNK|^UTINIF|^RELGOLD|^MASPTOP|ADD$')
KEEPNAMES = {'SKYGOLD', 'RBZGOLD', 'MANAPPURAM', 'SHOWCASE'}

# ---------------------------------------------------------------- splits and bonuses
def ratio_of(t):
    if re.search(r'ncrps|ncd|debenture|preference', t, re.I): return 0
    r, hit = 1.0, False
    for m in re.finditer(r'bonus[^\d]*(\d+)\s*:\s*(\d+)', t, re.I): r *= 1 + int(m[1]) / int(m[2]); hit = True
    if re.search(r'split|division|consolid', t, re.I):
        n = [float(x) for x in re.findall(r'R[se]\.?\s*(\d+(?:\.\d+)?)', t)]
        if len(n) >= 2 and n[0] > 0 and n[1] > 0: r *= n[0] / n[1]; hit = True
    return r if hit else None if re.search(r'demerger|rights|scheme|arrangement', t, re.I) else 0
ACT = {}
for s, ex, t in {tuple(x[:3]) for x in REF['ca']}:
    q, r = nse(ex), ratio_of(t)
    if q and r != 0: ACT.setdefault(s, {}).setdefault(q, set()).add(r)
COMMON = np.array([1.5, 2, 2.5, 3, 4, 5, 6, 10, 11, 20, 50, 100]); guess, realfall = [], []
crash = []
def adjust(k):
    di, x = part[k]; o, c = x[:, 0], x[:, 3]; n = len(c); f = np.ones(n)
    if n < 2: return f
    g = c[:-1] / o[1:]; t = D[di]; ev = {}
    for nm in aka[k]:
        for q, rs in ACT.get(nm, {}).items():
            hard = [r for r in rs if r]; R = float(np.prod(hard)) if hard else None
            if R and abs(R - 1) > 0.01:
                w = np.flatnonzero((t[1:] >= q - 5) & (t[1:] <= q + 10))
                if len(w):
                    j = w[np.argmin(np.abs(np.log(g[w] / R)))]
                    if abs(np.log(g[j] / R)) < min(0.3, abs(np.log(g[j]))): ev[j + 1] = R
            if None in rs:
                j = int(np.searchsorted(t, q))
                if 1 <= j < n and t[j] - q <= 10 and j not in ev and g[j - 1] > 1.05: ev[j] = g[j - 1]
    for j in np.flatnonzero((g > 1.28) | (g < 1 / 1.28)):
        if j + 1 in ev: continue
        r = g[j]; near = COMMON[np.argmin(np.abs(np.log(COMMON / r)))]
        if r < 1: ev[j + 1] = r                                       # upward jump that no price limit allows: never counted as a gain
        elif abs(r / near - 1) < 0.1: ev[j + 1] = near; guess.append((k, di[j + 1], r))
        else: realfall.append((k, di[j + 1], r))                      # no official event and no clean ratio: a real loss, kept
    for j in np.flatnonzero((g >= 1.21) & (g <= 1.28)):
        if j + 1 not in ev: crash.append((k, di[j + 1], g[j]))
    for j, r in ev.items(): f[:j] /= r
    return f

# ---------------------------------------------------------------- one column per share, one row per day
gold = part.get(ids.get('GOLDBEES'))
use = [k for k in part if len(part[k][0]) >= 60 and names[k] not in REF['etf'] and (names[k] in KEEPNAMES or not FUND.search(names[k]))]; M = len(use); nm = [names[k] for k in use]
def grid(): return np.full((N, M), np.nan, np.float32)
TO, F6, F12, NGT, RAW, ADJP, WEEK, DLV = (grid() for _ in range(8)); ser = {}; endd = np.zeros(M, int)
for j, k in enumerate(use):
    di, x = part[k]; f = adjust(k); o, h, l, c = (x[:, i] * f for i in range(4)); n = len(c); endd[j] = di[-1]; ser[j] = (di, o, h, l, c, x[:, 3], x[:, 5])
    if n <= 252: continue
    p = np.arange(252, n); tv = x[:, 3] * x[:, 4]; TO[di[p], j] = np.median(np.lib.stride_tricks.sliding_window_view(tv, 63)[p - 62], axis=1)
    r = np.r_[0, np.log(c[1:] / c[:-1])]; s1, s2, sn = (np.cumsum(v) for v in (r, r * r, np.r_[0, np.log(o[1:] / c[:-1])])); m = (s1[p] - s1[p - 252]) / 252
    vol = np.sqrt(np.maximum(1e-8, (s2[p] - s2[p - 252]) / 252 - m * m) * 252)
    F6[di[p], j] = (c[p - 21] / c[p - 147] - 1) / vol; F12[di[p], j] = (c[p - 21] / c[p - 252] - 1) / vol; NGT[di[p], j] = (sn[p] - sn[p - 252]) / 252
    RAW[di[p], j] = x[p, 3]; ADJP[di[p], j] = c[p]; WEEK[di[p], j] = c[p] / c[p - 5]; DLV[di[p], j] = x[p, 5]
say(f'{M} shares, {nren} renames joined, {int((endd < N - 30).sum())} shares that stopped trading are included, {time.time() - T00:.0f}s')
big = lambda L: [(nm[use.index(k)] if k in use else names[k], days[d], round(r, 2)) for k, d, r in L if d < N and k in part and TOK.get((k, d), 0) > 2e7]
uix = {k: j for j, k in enumerate(use)}; TOK = {(k, d): float(np.nan_to_num(TO[d, uix[k]])) for k, d, r in guess + realfall + crash if k in uix}
say('falls over 22% at the open read as a split without an official record, in shares trading over Rs 2 crore a day:', len(big(guess)), big(guess)[:12]); say('... kept as real losses:', len(big(realfall)), big(realfall)[:20]); say('real falls of 17-22% at the open (the app code turns some of these into a 1.25 split):', len(big(crash)), big(crash)[:20])

# NSE's own restated previous closes (only in the recent reference file) as a referee for the split handling
if REF['prev']:
    dix = {d: i for i, d in enumerate(days)}; ok = tot = 0; miss = []; extra = 0; gaps = []
    for d, L in REF['prev'].items():
        i = dix.get(d)
        if not i: continue
        if len(L) > 300: gaps.append(d); continue
        P = {a: b / c for a, b, c in L if c > 0}
        for s, r in P.items():
            j = uix.get(ids.get(s, -1))
            if j is None or abs(np.log(r)) < 0.1 or not TO[i, j] > 2e7: continue
            di, o, h, l, c, raw, dl = ser[j]; q = np.searchsorted(di, i); mine = (c[q - 1] / raw[q - 1]) / (c[q] / raw[q]); tot += 1
            if abs(np.log(mine / r)) < 0.06: ok += 1
            else: miss.append((s, d, round(1 / r, 2), round(1 / mine, 2)))
    say(f'splits against NSE restated closes (shares over Rs 2 crore a day): {ok} of {tot} agree; differ (name, day, NSE, mine):', miss[:15]); say('sessions missing from the file (all previous closes differ), next day:', gaps)

# ---------------------------------------------------------------- lists
def zed(v): s = v.std(); return np.clip((v - v.mean()) / (s if s > 0 else 1), -3, 3)
memo = {}
def ranked(d, kind='night', price=RAW, rng=None):
    key = (d, kind, id(price))
    if rng is None and key in memo: return memo[key]
    el = np.flatnonzero((price[d] >= 20) & np.isfinite(TO[d])); u = el[np.argsort(-TO[d, el], kind='stable')[:300]]
    if not len(u): return []
    mom = zed(F6[d, u].astype(float)) + zed(F12[d, u].astype(float)); s = mom if kind in ('mom',) else zed(mom) + zed(NGT[d, u].astype(float))
    if rng is not None: s = rng.random(len(u))
    ban = WEEK[d, u] <= 0.85
    if kind != 'mom': ban = ban | (DLV[d, u] >= 99.5)                # delivered in full: a trade-for-trade share
    q = np.argsort(-s, kind='stable'); r = [(int(u[i]), bool(ban[i]), float(TO[d, u[i]])) for i in q]
    if rng is None: memo[key] = r
    return r
dense = {}
def px(j):
    if j not in dense:
        di, o, h, l, c, raw, dl = ser[j]; L = []
        for v in (o, h, l, c, np.r_[np.nan, c[:-1]], raw, dl): w = np.full(N, np.nan); w[di] = v; L.append(array('d', w.tobytes()))
        dense[j] = L
    return dense[j]
def side(to): return 0.00125 + (0.0015 if to < 2e8 else 0.0007 if to < 1e9 else 0.0003)      # delivery charges and slippage, one way

# ---------------------------------------------------------------- daily plan
def daily(a, n=10, inv=0.8, per=0.0006, so=0.0, sc=0.0, need=0.0, capgap=None, atlimit=False, half=False, money=False, t2t=False, band=False, K=None, fee=0.0, sell=True, lag=0, rng=None, price=RAW, lost=0.8, skip=None, noeve=False, tally=None):
    x = np.zeros(N); cash, E, H, plan = 1.0, 1.0, {}, None      # H: share -> [quantity, last price, bought on, turnover, last seen, waiting to be bought back, leaving, value paid]
    flat = lambda: fee / K * E if fee else 0.0
    for d in range(a, N):
        c0, sold = cash, 0.0; todo = []; pnl0 = {}
        for j in list(H):
            h = H[j]; O, Hi, Lo, C, PC, RW, DL = px(j); o = O[d]
            if tally is not None: pnl0[j] = h[0] * h[1]
            if o != o:
                if d - h[4] > 20: cash += h[0] * h[1] * lost; del H[j]
                continue
            c, p = C[d], PC[d]; h[4] = d; down = Hi[d] == Lo[d] and c < p
            if plan and j not in plan[0]: h[6] = True
            if h[6]:
                if not h[0]: del H[j]
                elif not down:
                    v = h[0] * o * (1 - so) * (1 - side(h[3])) - flat(); cash += v; sold += v
                    if tally is not None: tally[j] = tally.get(j, 0) + (v - pnl0[j]) / E
                    del H[j]
                else: h[1] = c
                continue
            if h[5]: todo.append((j, False, o)); continue
            if d - h[2] < 2 or not sell or down or not o >= p * (1 + need) or (t2t and DL[d] >= 99.5) or (noeve and short[d]):
                if tally is not None: tally[j] = tally.get(j, 0) + h[0] * (c - h[1]) / E
                h[1] = c; continue
            s = p if atlimit else (p + o) / 2 if half else o
            if capgap: s = min(s, p * (1 + capgap))
            s *= 1 - so; q = h[0]; cash += q * s; sold += q * s; cash -= flat(); h[5] = q; h[0] = 0.0; todo.append((j, True, s))
        for j, today, s in todo:
            h = H[j]; O, Hi, Lo, C, PC, RW, DL = px(j); c, p = C[d], PC[d]; mv = c / p - 1; full = c == Hi[d] and mv > 0.045
            if band and not full: full = c >= Hi[d] * 0.996 and min(abs(mv - z) for z in (0.05, 0.1, 0.2)) < 0.003
            P = c * (1 + sc); q = h[5]; h[1] = c; cost = q * P + flat()
            if money and cost > max(0.0, cash - 0.2 * sold): full = True
            if full:
                if today: cash -= q * s * side(h[3])                 # becomes a delivery sale
                if tally is not None and today: tally[j] = tally.get(j, 0) + (q * s - pnl0[j]) / E
                continue
            cash -= cost + (q * s * per if today else q * P * side(h[3])); h[0], h[5] = q, 0.0
            if not today: h[2] = d
            if tally is not None and today: tally[j] = tally.get(j, 0) + (q * s - pnl0[j] + q * c - cost - q * s * per) / E
        if plan:
            now = cash + sum((h[0] or h[5]) * h[1] for h in H.values()); aim = inv * now / n; left = n - len(H)
            for j, ban, to in plan[1]:
                if left <= 0: break
                if j in H or ban: continue
                O, Hi, Lo, C, PC, RW, DL = px(j); c = C[d]
                if c != c or (c == Hi[d] and c / PC[d] - 1 > 0.045): continue
                amt = min(aim, max(0.0, cash - (0.2 * sold if money else 0)) / left)
                if amt < aim / 4: break
                if K: amt = int(amt / now * K / RW[d]) * RW[d] / K * now
                if amt <= 0: continue
                cash -= amt + flat(); H[j] = [amt * (1 - side(to)) / (c * (1 + sc)), c, d, to, d, 0.0, False, amt]; left -= 1
            plan = None
        E1 = cash + sum(h[0] * h[1] for h in H.values()); x[d] = E1 / E - 1; E = E1
        if (d - a) % 21 == 0 and d < N - 1:
            R = [r for r in ranked(d - lag, 'night', price, rng) if not skip or r[0] not in skip]; top = R[:2 * n]; best = {r[0] for r in top}; plan = ({j for j in H if j in best}, top)
    return x

# ---------------------------------------------------------------- monthly plan
gr = np.zeros(N)
if gold:
    di, xg = gold; c = xg[:, 3].copy(); g = c[:-1] / xg[1:, 0]
    for j in np.flatnonzero(g > 1.28): c[:j + 1] /= COMMON[np.argmin(np.abs(np.log(COMMON / g[j])))]
    w = np.full(N, np.nan); w[di] = c; l = np.nan
    for i in range(N):
        if w[i] == w[i]:
            if l == l: gr[i] = w[i] / l - 1
            l = w[i]
def monthly(a, n=15, worse=0.0, K=None, money=False, gw=0.3, lost=0.8, price=RAW, lag=0):
    x = np.zeros(N); cash, E, H, plan, leave = 1.0, 1.0, {}, None, set()
    for d in range(a, N):
        sold = 0.0
        if plan: leave = {j for j in H if j not in plan[0]}
        for j in list(leave):
            O, Hi, Lo, C, PC, RW, DL = px(j); o = O[d]
            if j not in H or o != o or (Hi[d] == Lo[d] and C[d] < PC[d]): continue
            v = H[j][0] * o * (1 - worse) * (1 - side(H[j][2])); cash += v; sold += v; del H[j]; leave.discard(j)
        if plan:
            now = cash
            for j, h in H.items(): o = px(j)[0][d]; now += h[0] * (o if o == o else h[1])
            left = n - len(H)
            for j, ban, to in plan[1]:
                if left <= 0 or cash - (0.2 * sold if money else 0) <= 0.001 * now: break
                if j in H or ban: continue
                O, Hi, Lo, C, PC, RW, DL = px(j); o = O[d]
                if o != o or (Hi[d] == Lo[d] and C[d] > PC[d]): continue
                amt = min(now / n, (cash - (0.2 * sold if money else 0)) / left)
                if K: P = o * RW[d] / C[d]; amt = int(amt / now * K * (1 - gw) / P) * P / (K * (1 - gw)) * now
                if amt <= 0: continue
                cash -= amt; H[j] = [amt * (1 - side(to)) / (o * (1 + worse)), o, to, d]; left -= 1
            plan = None
        for j in list(H):
            c = px(j)[3][d]; h = H[j]
            if c == c: h[1] = c; h[3] = d
            elif d - h[3] > 20: cash += h[0] * h[1] * lost; del H[j]; leave.discard(j)
        E1 = cash + sum(h[0] * h[1] for h in H.values()); x[d] = E1 / E - 1; E = E1
        if (d - a) % 21 == 0 and d < N - 1: top = ranked(d - lag, 'mom', price)[:2 * n]; best = {r[0] for r in top}; plan = ({j for j in H if j in best}, top)
    u, v, y = 1 - gw, gw, np.zeros(N)                                # shares and gold, put back to 70/30 every 21 sessions at 0.3% of what moves
    for d in range(a + 1, N):
        s = u + v
        if (d - a - 1) % 21 == 0: t = (1 - gw) * s; f = 0.003 * abs(t - u); u, v = t - f * (1 - gw), gw * s - f * gw
        u *= 1 + x[d]; v *= 1 + gr[d]; y[d] = (u + v) / s - 1
    return y

# ---------------------------------------------------------------- results
T0 = 253; A0 = T0 + 21; OFF = range(0, 19, 3); at = lambda s: int(np.searchsorted(D, ordn(s)))
WIN = {n: (max(A0, at(p)), min(N, at(q))) for n, p, q in (('2005-2010', '2005-01-01', '2011-01-01'), ('2011-2021', '2011-01-01', '2022-01-01'), ('2022-now', '2022-01-01', '2100-01-01'), ('2023-now', '2023-01-01', '2100-01-01'), ('2025-now', '2025-01-01', '2100-01-01'))}
WIN = {n: w for n, w in WIN.items() if w[1] - w[0] > 100}; say('windows (yearly return / average worst fall):', {n: f'{days[p]}..{days[q - 1]}' for n, (p, q) in WIN.items()})
def stat(x, w):
    p, q = w; e = np.cumprod(1 + x[p:q]); pk = np.maximum.accumulate(np.r_[1, e]); return e[-1] ** (365.25 / (D[q - 1] - D[p - 1])) - 1, float((1 - np.r_[1, e] / pk).max())
BASE = {}
def row(name, f, group, keep=False):
    XS = [f(T0 + o) for o in OFF]; s = {w: [stat(x, WIN[w]) for x in XS] for w in WIN}; m = {w: np.mean([v[0] for v in s[w]]) for w in WIN}; BASE.setdefault(group, m)
    say(name.ljust(58), ' | '.join(f'{w} {pct(m[w]):>6}/{100 * np.mean([v[1] for v in s[w]]):.0f} ({100 * (m[w] - BASE[group][w]):+.1f})' for w in WIN)); return XS
def years(XS): return ' '.join(f"{y % 100:02d}:{100 * np.mean([np.prod(1 + x[max(A0, 0):][yr[A0:] == y]) for x in XS]) - 100:.0f}" for y in range(yr[A0], yr[-1] + 1))
say('In brackets: points a year against the first row of the group.\n\nDAILY PLAN'); tl = [{} for _ in OFF]
B = row('as written', lambda a: daily(a, tally=tl[(a - T0) // 3]), 'd'); say('  each year:', years(B))
for w in WIN: v = [stat(x, WIN[w])[0] for x in B]; say(f'  {w}: start days from {pct(min(v))} to {pct(max(v))}')
R = lambda name, **k: row(name, lambda a: daily(a, **k), 'd')
R('list made one day earlier (look-ahead test)', lag=1); R('Rs 20 rule on split-adjusted price (as in the app code)', price=ADJP)
row('10 shares at random from the same 300, same routine', lambda a: daily(a, rng=np.random.default_rng(a)), 'd'); R('no morning sale, shares simply held', sell=False); R('stopped shares lose everything', lost=0.0); R('evening sessions not traded', noeve=True)
say(' prices'); R('open filled 0.1% worse', so=0.001); R('close filled 0.1% worse', sc=0.001); R('both 0.1% worse', so=0.001, sc=0.001); R('both 0.2% worse', so=0.002, sc=0.002)
R('sold only when the open is 0.2% above the limit', need=0.002); R('jump at the open counted up to 3% only', capgap=0.03); R('half of the opening jump', half=True); R('sold at the limit price, never better', atlimit=True)
say(' rules of the market and the broker'); R('buy back only with cash + 80% of the sale', money=True); R('100% delivery days: no same-day sale', t2t=True); R('no buying near any upper limit (5/10/20%)', band=True)
say(' small accounts (account size held constant)')
for K in (40000, 150000):
    t = f'Rs {K:,}'; R(f'{t} whole shares', K=K); R(f'{t} whole shares, Rs 5 + tax per order', K=K, fee=5.9)
REAL = dict(so=0.0005, sc=0.0005, money=True, t2t=True, band=True, noeve=True)
r0 = R('ALL market rules + 0.05% worse each way', **REAL); R('ALL, prices 0.1% worse each way', **{**REAL, 'so': 0.001, 'sc': 0.001})
for K in (40000, 150000): R(f'ALL + Rs {K:,} whole shares', K=K, **REAL)
R('ALL + Rs 1,50,000 whole shares, 0.1% worse each way', K=150000, **{**REAL, 'so': 0.001, 'sc': 0.001}); R('ALL, no morning sale (shares held)', sell=False, **REAL)
say('  each year, ALL market rules:', years(r0))
say(' concentration')
for w, (p, q) in WIN.items():
    a, b = [], []
    for x in B: v = x[p:q].copy(); s = np.sort(v); z = v.copy(); z[np.argsort(-v)[:10]] = 0; y = np.zeros(N); y[p:q] = z; a.append(stat(y, (p, q))[0]); b.append(np.mean(v > 0))
    say(f'  {w}: without its 10 best days {pct(np.mean(a))} a year; days with a gain {pct(np.mean(b))}%')
tt = {}
for t in tl:
    for j, v in t.items(): tt[j] = tt.get(j, 0) + v / len(tl)
top = sorted(tt, key=lambda j: -tt[j]); S = sum(tt.values()); say(f'  {len(tt)} shares held; the 5 best gave {pct(sum(tt[j] for j in top[:5]) / S)}% of the summed daily gains, the 10 best {pct(sum(tt[j] for j in top[:10]) / S)}%:', ', '.join(nm[j] for j in top[:10]))
R('without the 5 best shares (chosen with hindsight)', skip=set(top[:5]))
say(' opening prices of the 20 best-ranked shares, each review day to the next: average jump, and how the profit splits by size of jump')
for y in range(yr[A0], yr[-1] + 1):
    g, dd, eq, ext, tos = [], [], 0, 0, []
    for d in range(A0, N - 1, 21):
        if yr[d] != y: continue
        for j, _, to in ranked(d)[:20]:
            O, Hi, Lo, C, PC, RW, DL = px(j); tos.append(to)
            for e in range(d + 1, min(N, d + 22)):
                if O[e] == O[e]: g.append(O[e] / PC[e] - 1); dd.append(C[e] / O[e] - 1); eq += O[e] == PC[e]; ext += O[e] == Hi[e]
    if g: g, dd = np.array(g), np.array(dd); u = g >= 0; say(f'  {y}: open/close {100 * g.mean():+.2f}%, day {100 * dd.mean():+.2f}%, sold {pct(u.mean())}% of days, gain per sale {-100 * dd[u].mean():.2f}%, small jumps (<0.5%) {-100 * dd[u & (g < .005)].mean():+.2f}%, large (>2%) {-100 * dd[g > .02].mean():+.2f}%, open = limit {pct(eq / len(g))}%, open = high {pct(ext / len(g))}%, middle turnover Rs {np.median(tos) / 1e7:.0f} crore a day; one order (8% of the account) is 0.1% of it at Rs {np.median(tos) * 0.001 / 0.08 / 1e5:.0f} lakh')
for w, (p, q) in WIN.items(): e = np.mean([np.prod(1 + x[p:q]) for x in B]); say(f'  {w}: Rs 1.5 lakh would become Rs {1.5 * e:.0f} lakh on paper')
if not np.isfinite(DLV[:max(A0, at('2021-01-01'))]).any() and yr[0] < 2021: say('  delivery % is missing before 2021: trade-for-trade shares cannot be recognised there, by this file or by the app code')
say('\nMONTHLY PLAN'); m0 = row('as written, 30% gold', monthly, 'm'); say('  each year:', years(m0)); Q = lambda name, **k: row(name, lambda a: monthly(a, **k), 'm')
Q('shares only, no gold', gw=0.0); Q('list made one day earlier', lag=1); Q('Rs 20 rule on split-adjusted price (as in the app code)', price=ADJP); Q('every fill 0.1% worse', worse=0.001); Q('every fill 0.3% worse', worse=0.003); Q('buying with cash + 80% of the sale', money=True); Q('stopped shares lose everything', lost=0.0)
for K in (40000, 150000): Q(f'Rs {K:,} whole shares', K=K)
Q('ALL: 0.1% worse, 80% rule, Rs 40,000 whole shares', worse=0.001, money=True, K=40000); Q('ALL: 0.1% worse, 80% rule, Rs 1,50,000 whole shares', worse=0.001, money=True, K=150000)
ixs = np.array([(REF['index'].get(d) or {}).get('Nifty 500', [0, 0, 0, np.nan])[3] for d in days], float); l = np.nan; xi = np.zeros(N)
for i in range(N):
    if ixs[i] > 0:
        if l == l: xi[i] = ixs[i] / l - 1
        l = ixs[i]
say('Nifty 500 without dividends'.ljust(58), ' | '.join(f'{w} {pct(stat(xi, WIN[w])[0])}/{100 * stat(xi, WIN[w])[1]:.0f}' for w in WIN)); say(f'done in {time.time() - T00:.0f}s')
