# Learning models, retrained every January on earlier days only. Settings were fixed on 2026-12-25 before the first run; nothing here was tuned on results.
# usage: python3 tools/mltrain.py <dir with mlfeat output> <first test year> [monthly,overnight,day]
import sys, json, time
import numpy as np, lightgbm as lgb

D, Y0 = sys.argv[1], int(sys.argv[2]); WHAT = (sys.argv[3] if len(sys.argv) > 3 else 'monthly,overnight,day').split(',')
info = json.load(open(f'{D}/info.json')); n = info['rows']; F, G, H, K = len(info['names']), len(info['raw']), len(info['open']), len(info['y'])
X = np.fromfile(f'{D}/X.f32', np.float32).reshape(n, F); R = np.fromfile(f'{D}/R.f32', np.float32).reshape(n, G); Z = np.fromfile(f'{D}/Z.f32', np.float32).reshape(n, H); M = np.fromfile(f'{D}/M.i32', np.int32).reshape(n, 3); Y = np.fromfile(f'{D}/Y.f32', np.float32).reshape(n, K)
d, rk = M[:, 0], M[:, 2]; day = info['day']; year = np.array([int(x[:4]) for x in day]); iy = {k: i for i, k in enumerate(info['y'])}; starts = {y: int(np.argmax(year == y)) for y in range(Y0, year.max() + 1) if (year == y).any()}
edges = np.flatnonzero(np.diff(d)) + 1; seg = np.concatenate([[0], edges, [n]]); t0 = time.time()
def log(*a): print(f'{time.time() - t0:7.0f}s', *a, flush=True)

def gauss_rank(y):  # per day: rank of the later return, spread like a bell curve
    from statistics import NormalDist
    inv = np.array([NormalDist().inv_cdf((i + 0.5) / 1000) for i in range(1000)], np.float32); o = np.full(n, np.nan, np.float32)
    for a, b in zip(seg[:-1], seg[1:]):
        v = y[a:b]; ok = np.flatnonzero(~np.isnan(v))
        if len(ok) > 50: r = np.empty(len(ok)); r[np.argsort(v[ok], kind='stable')] = (np.arange(len(ok)) + 0.5) / len(ok); o[a + ok] = inv[np.minimum(999, (r * 1000).astype(int))]
    return o
def demean(y, cap):  # per day: return minus the day's average, cut at +-cap
    o = np.clip(y, -cap, cap)
    for a, b in zip(seg[:-1], seg[1:]):
        if not np.isnan(o[a:b]).all(): o[a:b] -= np.nanmean(o[a:b])
    return o
def gbm(A, y, tr, te, leaves, rate, trees, minc, seeds, l2=20.0):
    ds = lgb.Dataset(A[tr], y[tr], free_raw_data=True); p = np.zeros(te.sum() if te.dtype == bool else len(te))
    for s in range(seeds):
        m = lgb.train(dict(objective='regression', num_leaves=leaves, learning_rate=rate, min_data_in_leaf=minc, feature_fraction=0.4, bagging_fraction=0.5, bagging_freq=1, lambda_l2=l2, max_bin=63, verbose=-1, seed=100 + s, num_threads=0), ds, trees); p += m.predict(A[te]) / seeds
    return p.astype(np.float32), m
def ridge(A, y, tr, te, lam=0.02):
    a = A[tr].astype(np.float64); b = y[tr].astype(np.float64); w = np.linalg.solve(a.T @ a + lam * len(a) / 12 * np.eye(a.shape[1]), a.T @ (b - b.mean())); return (A[te] @ w).astype(np.float32)

out = {}
def alloc(k): out[k] = np.full(n, np.nan, np.float32); return out[k]
if 'monthly' in WHAT:
    T = {H_: gauss_rank(Y[:, iy[f'm{H_}']]) for H_ in (21, 63)}
    for H_ in (21, 63): alloc(f'g{H_}'); alloc(f'l{H_}')
    for y, s in starts.items():
        te = np.flatnonzero((d >= s) & (year[d] == y))
        for H_ in (21, 63):
            tr = np.flatnonzero((d + 2 + H_ < s) & (d % 5 == 0) & ~np.isnan(T[H_])); p, m = gbm(X, T[H_], tr, te, 31, 0.04, 300, 1000, 3); out[f'g{H_}'][te] = p; out[f'l{H_}'][te] = ridge(X, T[H_], tr, te)
        log('monthly', y, 'trained on', len(tr))
    imp = sorted(zip(m.feature_importance('gain'), info['names']), reverse=True); log('monthly: most used', [k for _, k in imp[:12]])
if 'overnight' in WHAT:
    A = np.hstack([X, R[:, :8]]); B = np.hstack([X, R[:, :7], R[:, 8:9]]); liq = rk < 300
    for tag, mat, col, lead in (('onLag', B, 'onLag', 3), ('on', A, 'on', 2)):
        y = demean(Y[:, iy[col]], 0.06); alloc(tag)
        for yr, s in starts.items():
            te = np.flatnonzero((year[d] == yr) & (d >= s)); tr = np.flatnonzero((d + lead < s) & ~np.isnan(y) & liq); p, m = gbm(mat, y, tr, te, 31, 0.05, 200, 2000, 2); out[tag][te] = p; log(tag, yr, 'trained on', len(tr))
        imp = sorted(zip(m.feature_importance('gain'), info['names'] + info['raw'][:8]), reverse=True); log(tag, 'most used', [k for _, k in imp[:12]])
if 'day' in WHAT:
    A = np.hstack([X, R[:, :7], Z]); liq = rk < 200; has = ~np.isnan(Z[:, 0])
    for tag, col in (('dayL', 'dayLong'), ('dayS', 'dayShort')):
        y = np.clip(Y[:, iy[col]], -0.08, 0.08); alloc(tag)
        for yr, s in starts.items():
            te = np.flatnonzero((year[d] == yr) & (d >= s) & has); tr = np.flatnonzero((d + 2 < s) & ~np.isnan(y) & liq & has); p, m = gbm(A, y, tr, te, 31, 0.05, 200, 2000, 2); out[tag][te] = p; log(tag, yr, 'trained on', len(tr))
        imp = sorted(zip(m.feature_importance('gain'), info['names'] + info['raw'][:7] + info['open']), reverse=True); log(tag, 'most used', [k for _, k in imp[:12]])
for k, v in out.items(): v.tofile(f'{D}/p_{k}.f32')
json.dump(list(out), open(f'{D}/preds.json', 'w')); log('done')
