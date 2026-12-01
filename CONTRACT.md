# SwingEdge Pro — interface contract (shared by all workers)

Repo root: /home/claude/swingedge-pro  (ES modules everywhere, Node 22, no TypeScript)

## Engine (owned by orchestrator, folder `engine/`)
`import { createEngine } from './engine/index.js'`
`const engine = createEngine({ mode: 'live' | 'demo' })`
- `engine.start()` / `engine.stop()`
- `engine.onUpdate(cb)` -> returns unsubscribe fn. `cb(state)` fires on any change, at most 1x/second.
- `engine.getState()` -> same shape as below.

state = {
  asOf: number,                       // epoch ms of the last price tick used
  session: 'PRE' | 'OPEN' | 'CLOSED',
  feed: 'LIVE' | 'DELAYED' | 'OFFLINE',
  picks: [{
    symbol: string,                   // e.g. "RELIANCE"
    name: string,                     // display name
    kind: 'INTRADAY' | 'SWING',
    buy: number, target: number, stop: number,   // rupees, 2 decimals, tick-aligned (0.05)
    ltp: number | null                // live last traded price, same instant for every row
  }]                                  // already sorted, already locked for the day; UI must NOT re-sort on tick
}

## Product rules for UI (HARD)
- ONE screen. Two sections only: INTRADAY, SWING. Each row shows ONLY: symbol, buy, target, stop loss (+ small live LTP).
- Nothing else visible: no scores, no reasons, no charts, no settings, no menus, no model/learning info.
- Only a tiny status dot (green LIVE / amber DELAYED / red OFFLINE) is allowed, so a stale price is never silent.
- Rows must not reorder or flicker on price ticks; only the LTP number updates (flash colour is fine).
- Dark theme, mobile-first (360–430px wide), tabular numerals, large tap-safe rows. Genuine finance-app look, not "AI" gradients.

## Build layout
- `web/index.html`, `web/main.js` (entry), `web/ui.js` (`export function mountUI(rootEl, engine)`), `web/style.css`
- `web/main.js` imports `createEngine` from '../engine/index.js'; `?demo` in URL => `createEngine({mode:'demo'})`.
- `package.json` scripts: `build` (esbuild bundles web/main.js + css + index.html into `dist/`), `test`, `cap:sync`.
- Capacitor `webDir` = `dist`. App id `com.swingedge.pro`, name `SwingEdge Pro`.
- CI: `.github/workflows/android.yml` builds a debug APK and uploads it as an artifact.
