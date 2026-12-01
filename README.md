# SwingEdge Pro
One screen: INTRADAY and SWING picks with buy / target / stop-loss and a live LTP. Everything else runs hidden in `engine/`.

- `engine/` multi-factor scoring (trend, momentum, relative strength, volume, delivery %, PE/PB vs sector, flows, news, VWAP/ORB), ATR-based levels, and a self-learning loop: online learner trains on every resolved trade; a champion/challenger gate (prequential log-loss + deflated-Sharpe) decides when picks actually change; auto-rollback on decay.
- Picks lock once (swing pre-open, intraday 09:30 IST) and keep fixed levels until target/stop/expiry. Only LTP ticks.
- `tools/ingest.mjs` + `data.yml`: nightly NSE bhavcopy snapshot (prices + delivery %). Fundamentals and news feeds are hooks, not wired yet.
- Live prices: mStock REST adapter (`engine/feed.js`) needs your API key + daily access token; unverified against a live account.
- Test: `npm test`. Build web: `npm run build`. APK: push to GitHub, Actions builds it.
- Demo: open `index.html?demo` (synthetic data only).
