# SwingEdge Pro

Android app for Indian shares (NSE). One screen says what to do and when; the analysis runs every evening on GitHub.

- **Daily plan** (`engine/night.js`, `tools/nightplan.mjs`): 10 strong shares held overnight, sold in the opening auction when they open at or above yesterday's close, bought back at the close. A share that has crashed (15% in two sessions) or is stuck at its lower limit is not bought back that day (`unsafe`). Tests: `tools/nighttest*.mjs`, `tools/nightfinal.mjs`, results in `state/nightfinal.json`.
- **Monthly plan** (`engine/rotation.js`, `tools/rotationplan.mjs`): the 15 strongest shares plus 30% gold, reviewed about once a month.
- **Big-drop days** (`engine/dip.js`, `tools/dipplan.mjs`): buys sharp opening drops when the whole market opens 1% or more down.
- Swing, everyday intraday and option picks are switched off: they did not make money in testing.
- Option picks, if switched on by hand (`engine/fno.js`, `ENTRY`): each waits for its share to break the morning range, is priced at the live asking price, and must be sold by 3 pm. One pick per sector and side. Old or stuck prices are refused. These are safety rules, not a tested edge.

Everything is on paper first. Rules, costs and pass marks are written into each test file before its first run; results, including the failures, are in `state/`. Learning models that were tried and not used: `tools/mltrain.py`, `tools/mleval.mjs`, `tools/daytest.mjs`.

`engine/` rules and live prices, `web/` screens, `tools/` nightly jobs and tests, `.github/workflows/android.yml` nightly data and APK. mStock login details stay encrypted on the phone and are never uploaded.
