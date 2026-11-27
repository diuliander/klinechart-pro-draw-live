# Example: KLineChart Pro Draw Live with live TradingView data

A small Node.js server that pulls candles from TradingView with
[`@mathieuc/tradingview`](https://github.com/Mathieu2301/TradingView-API) and feeds
KLineChart Pro Draw Live in the browser.

- **History**: `GET /api/history` (scrolling left loads older candles)
- **Real time**: WebSocket `/ws` (one stream per symbol/timeframe, shared between tabs, auto-reconnect)
- **Symbol search**: `GET /api/search` (the chart's search box queries TradingView)
- **Drawings saved to disk**: `data/drawings.json`, one entry per symbol
- **Favorite drawing tools**: `data/prefs.json`

## Requirements

- Node.js 20.19 or newer
- Internet access (npm registry and tradingview.com)
- A modern browser (Chrome, Edge, Firefox)

A TradingView account is optional.

## Run

Windows: double-click `start.bat`.

Any OS:

```bash
npm install
npm start
```

Open http://localhost:3000. To open a specific symbol: `http://localhost:3000/?symbol=BINANCE:BTCUSDT`
(any TradingView ticker in `EXCHANGE:SYMBOL` format, e.g. `OANDA:XAUUSD`, `FX:EURUSD`, `NASDAQ:AAPL`).

The page uses the `pt-BR` locale; change `locale` in `public/index.html` to `en-US` (or another
supported locale) if you prefer.

## Using your TradingView account (optional)

Without an account TradingView serves limited data: short intraday history (~7k one-minute
candles) and some feeds delayed or substituted. To use your account, copy `.env.example` to `.env`
and fill in `TV_SESSION` / `TV_SIGNATURE`.

## Files

| File | Purpose |
|---|---|
| `server.mjs` | Express + WebSocket server: history, real time, search, drawings, preferences |
| `public/index.html` | Page that creates the chart |
| `public/datafeed.js` | KLineChart Pro datafeed talking to the server |
| `public/drawings-sync.js` | Loads drawings/favorites from the server and saves every change |
| `public/vendor/klinecharts-pro/` | Prebuilt bundle of this fork (rebuild with `npm run build-core` at the repo root and copy `dist/klinecharts-pro.umd.js` + `.css` here) |

## Notes

`@mathieuc/tradingview` uses TradingView's unofficial API. It is meant for personal use and
may break if TradingView changes its protocol. Respect TradingView's terms of use.
