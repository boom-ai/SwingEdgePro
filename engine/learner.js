// Self-learning core: online logistic regression with champion/challenger promotion, leak-free (prequential) evaluation,
// Deflated-Sharpe gating and automatic rollback. It learns continuously; it only CHANGES what users see through the gate.
import { logloss, mean, dsr } from './stats.js';
const sig = z => 1 / (1 + Math.exp(-z));
export class Learner {
  constructor(names, prior = {}, o = {}) { this.names = names; this.w = names.map(k => prior[k] ?? 0); this.b = o.bias ?? -0.2; this.lr = o.lr ?? 0.05; this.l2 = o.l2 ?? 0.002; this.n = 0; }
  z(x) { let s = this.b; for (let i = 0; i < this.names.length; i++) s += this.w[i] * (x[this.names[i]] ?? 0); return s; }
  predict(x) { return sig(this.z(x)); }
  update(x, y, sw = 1) { const g = (this.predict(x) - y) * sw, lr = this.lr / Math.sqrt(1 + this.n / 400); for (let i = 0; i < this.w.length; i++) this.w[i] -= lr * (g * (x[this.names[i]] ?? 0) + this.l2 * this.w[i]); this.b -= lr * g; this.n++; }
  clone() { const c = new Learner(this.names, {}, { lr: this.lr, l2: this.l2 }); c.w = [...this.w]; c.b = this.b; c.n = this.n; return c; }
  toJSON() { return { w: this.w, b: this.b, n: this.n }; }
  static from(names, j, o) { const l = new Learner(names, {}, o); if (j) { l.w = j.w; l.b = j.b; l.n = j.n; } return l; }
}
export class Brain {
  constructor({ names, prior, state, opts = {} }) {
    this.names = names; this.o = { minN: 60, window: 120, margin: 0.004, dsrMin: 0.6, thr: 0.5, rbR: -0.25, ...opts };
    this.prior = new Learner(names, prior, opts);
    this.champion = state?.champion ? Learner.from(names, state.champion, opts) : this.prior.clone();
    this.challenger = state?.challenger ? Learner.from(names, state.challenger, opts) : this.champion.clone();
    this.history = state?.history ?? []; this.log = state?.log ?? []; this.trials = state?.trials ?? 0; this.base = state?.base ?? 0.45; this.events = state?.events ?? [];
  }
  score(x) { return this.champion.predict(x); }
  edge(x) { return this.score(x) - this.base; }
  // A resolved trade: x = features at pick time, R = realised R-multiple. y = was it a winner.
  observe(x, R) {
    const y = R > 0 ? 1 : 0, pC = this.challenger.predict(x), pH = this.champion.predict(x);
    this.log.push({ pC, pH, y, R }); if (this.log.length > 2000) this.log.shift();
    this.base = 0.98 * this.base + 0.02 * y;
    this.challenger.update(x, y, y ? 1 : 1); // challenger learns from EVERY resolved trade, immediately (prequential: predicted before update)
  }
  metrics() {
    const w = this.log.slice(-this.o.window), thr = this.o.thr;
    const llC = mean(w.map(s => logloss(s.pC, s.y))), llH = mean(w.map(s => logloss(s.pH, s.y)));
    const selC = w.filter(s => s.pC >= thr).map(s => s.R), selH = w.filter(s => s.pH >= thr).map(s => s.R);
    return { n: w.length, llC, llH, rC: selC.length ? mean(selC) : 0, rH: selH.length ? mean(selH) : 0, nC: selC.length, nH: selH.length, selC };
  }
  // Called often (every minute is fine): cheap, idempotent, and only promotes when the evidence clears every bar.
  tryPromote(now = Date.now()) {
    const m = this.metrics(); if (m.n < this.o.minN) return { promoted: false, reason: 'insufficient-data', m };
    this.trials++;
    const d = m.nC >= 20 ? dsr(m.selC, Math.min(50, this.trials)) : 0;
    const ok = m.llC < m.llH - this.o.margin && m.rC >= m.rH && d >= this.o.dsrMin;
    if (!ok) return { promoted: false, reason: 'gate-failed', m, dsr: d };
    this.history.push(this.champion.toJSON()); if (this.history.length > 5) this.history.shift();
    this.champion = this.challenger.clone(); this.log = []; this.trials = 0;
    this.events.push({ t: now, e: 'promote', llC: m.llC, llH: m.llH, dsr: d }); return { promoted: true, m, dsr: d };
  }
  // Champion decaying in live use -> fall back to the last known-good weights (or the economic prior).
  maybeRollback(now = Date.now()) {
    const sel = this.log.filter(s => s.pH >= this.o.thr).slice(-40).map(s => s.R);
    if (sel.length >= 30 && mean(sel) < this.o.rbR) {
      const prev = this.history.pop(); this.champion = prev ? Learner.from(this.names, prev) : this.prior.clone(); this.challenger = this.champion.clone(); this.log = [];
      this.events.push({ t: now, e: 'rollback', meanR: mean(sel) }); return true;
    } return false;
  }
  toJSON() { return { champion: this.champion.toJSON(), challenger: this.challenger.toJSON(), history: this.history, log: this.log.slice(-400), trials: this.trials, base: this.base, events: this.events.slice(-50) }; }
}
// Economically motivated priors (momentum, trend, relative strength, volume confirmation); everything else starts near zero and must EARN weight.
export const PRIORS = {
  SWING: { trend: 0.6, momentum: 0.7, relStrength: 0.6, breakout: 0.4, volSurge: 0.3, macdHist: 0.2, adxTrend: 0.3, rsiZone: 0.3, delivery: 0.2, quality: 0.2, valuation: 0.1, flows: 0.2, news: 0.15, squeeze: 0.1 },
  INTRADAY: { vwapPos: 0.5, relStrength: 0.4, volSurge: 0.4, momentum: 0.3, trend: 0.3, orb: 0.2, gapQuality: 0.2, news: 0.2, flows: 0.1, delivery: 0.1 },
};
