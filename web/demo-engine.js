const SEED = [
  ['INTRADAY', 'RELIANCE', 'Reliance Industries', 1412.5], ['INTRADAY', 'HDFCBANK', 'HDFC Bank', 1688.2],
  ['INTRADAY', 'INFY', 'Infosys', 1544.8], ['INTRADAY', 'SBIN', 'State Bank of India', 812.4],
  ['INTRADAY', 'TATAMOTORS', 'Tata Motors', 694.15], ['INTRADAY', 'AXISBANK', 'Axis Bank', 1121.6],
  ['SWING', 'LT', 'Larsen & Toubro', 3680.0], ['SWING', 'ITC', 'ITC', 428.35],
  ['SWING', 'BHARTIARTL', 'Bharti Airtel', 1925.7], ['SWING', 'SUNPHARMA', 'Sun Pharma', 1740.25],
  ['SWING', 'TITAN', 'Titan Company', 3420.9], ['SWING', 'MARUTI', 'Maruti Suzuki', 12480.0],
];
const tick = (n) => Math.round(n / 0.05) * 0.05;
const r2 = (n) => Math.round(n * 100) / 100;

export function createDemoEngine() {
  const subs = new Set();
  let timer = null;
  const state = {
    asOf: Date.now(), session: 'OPEN', feed: 'LIVE',
    picks: SEED.map(([kind, symbol, name, p]) => {
      const sw = kind === 'SWING';
      return { symbol, name, kind, buy: r2(tick(p)), target: r2(tick(p * (sw ? 1.08 : 1.012))),
        stop: r2(tick(p * (sw ? 0.96 : 0.994))), ltp: r2(p) };
    }),
  };
  const emit = () => subs.forEach((cb) => cb(state));
  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        state.picks = state.picks.map((p) => ({ ...p, ltp: r2(p.ltp * (1 + (Math.random() - 0.5) * 0.002)) }));
        state.asOf = Date.now();
        emit();
      }, 1000);
    },
    stop() { clearInterval(timer); timer = null; },
    onUpdate(cb) { subs.add(cb); return () => subs.delete(cb); },
    getState: () => state,
  };
}
