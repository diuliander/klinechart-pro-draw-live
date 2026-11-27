// Servidor: busca candles no TradingView (@mathieuc/tradingview) e entrega
// para o KLineChart Pro no navegador (HTTP para histórico, WebSocket para tempo real).
import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import { WebSocketServer } from 'ws';
import { getCandles, getQuotes, getSymbolInfo, searchMarkets, watchCandles } from '@mathieuc/tradingview';

try { process.loadEnvFile(); } catch { /* .env é opcional */ }

const PORT = Number(process.env.PORT || 3000);
const credentials = process.env.TV_SESSION && process.env.TV_SIGNATURE
  ? { session: process.env.TV_SESSION, signature: process.env.TV_SIGNATURE }
  : undefined;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/klinecharts', express.static(path.join(__dirname, 'node_modules/klinecharts/dist/umd')));

// ---------- utilitários ----------
const toKLine = (c) => ({
  timestamp: c.time * 1000,
  open: c.open,
  high: c.high,
  low: c.low,
  close: c.close,
  volume: c.volume ?? 0,
});

const precisionFromScale = (scale) => {
  const n = Number(scale);
  return n > 0 ? Math.max(0, Math.round(Math.log10(n))) : 2;
};

const ALLOWED_TF = /^(\d+S|\d+|\d*[DWM])$/;
const checkTf = (tf) => {
  if (!tf || !ALLOWED_TF.test(tf)) throw new Error(`Timeframe inválido: ${tf}`);
  return tf;
};

// ---------- busca de símbolos ----------
app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const markets = (await searchMarkets(q)).slice(0, 15);
    let scales = {};
    try {
      const quotes = await getQuotes({ symbols: markets.map((m) => m.id), fields: ['pricescale', 'currency_code'], credentials });
      scales = quotes;
    } catch { /* sem precisão, usa 2 */ }
    res.json(markets.map((m) => ({
      ticker: m.id,
      name: m.description,
      shortName: m.symbol,
      exchange: m.exchange,
      market: m.type,
      priceCurrency: m.currency || scales[m.id]?.currency_code,
      pricePrecision: precisionFromScale(scales[m.id]?.pricescale),
      volumePrecision: 0,
      type: m.type,
    })));
  } catch (e) {
    console.error('[search]', e.code ?? '', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- metadados de um símbolo ----------
app.get('/api/symbol', async (req, res) => {
  try {
    const symbol = String(req.query.symbol || '');
    const info = await getSymbolInfo({ symbol, credentials });
    res.json({
      ticker: symbol,
      name: info.description,
      shortName: info.name ?? symbol.split(':').pop(),
      exchange: info.exchange,
      market: info.type,
      priceCurrency: info.currency_code,
      pricePrecision: precisionFromScale(info.pricescale),
      volumePrecision: 0,
      type: info.type,
    });
  } catch (e) {
    console.error('[symbol]', e.code ?? '', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- histórico ----------
// ?symbol=OANDA:XAUUSD&tf=1&from=<unix seg>&to=<unix seg>
// O gráfico pede intervalos (from/to). Convertemos para "N candles até 'to'".
function tfSeconds(tf) {
  const m = /^(\d*)([SDWM]?)$/.exec(tf);
  const n = Number(m[1] || 1);
  switch (m[2]) {
    case 'S': return n;
    case 'D': return n * 86400;
    case 'W': return n * 7 * 86400;
    case 'M': return n * 30 * 86400;
    default: return n * 60;
  }
}

app.get('/api/history', async (req, res) => {
  try {
    const symbol = String(req.query.symbol || '');
    const timeframe = checkTf(String(req.query.tf || ''));
    const now = Math.floor(Date.now() / 1000);
    const step = tfSeconds(timeframe);
    const to = Math.min(Number(req.query.to) || now, now);
    const from = Number(req.query.from) || to - 500 * step;
    const count = Math.max(10, Math.min(Math.ceil((to - from) / step), 5000));
    const isLive = to >= now - 2 * step; // pedido "até agora" (1ª carga)

    let candles = [];
    try {
      candles = await getCandles({ symbol, timeframe, count, to: isLive ? undefined : to, credentials, timeoutMs: 30_000 });
    } catch (e) {
      if (e.code !== 'NO_DATA') throw e;
    }
    // Sem conta, o TradingView às vezes recusa 'to' no passado: carrega desde 'from' e recorta.
    if (!isLive && candles.length === 0) {
      try {
        candles = await getCandles({ symbol, timeframe, from, credentials, timeoutMs: 60_000 });
      } catch (e) {
        if (e.code !== 'NO_DATA') throw e;
      }
    }
    let out = candles.map(toKLine);
    if (!isLive) out = out.filter((k) => k.timestamp <= to * 1000);
    res.json(out);
  } catch (e) {
    console.error('[history]', e.code ?? '', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- desenhos (salvos em data/drawings.json) ----------
const DATA_DIR = path.join(__dirname, 'data');
const DRAWINGS_FILE = path.join(DATA_DIR, 'drawings.json');
let drawingsCache = null;
let writeChain = Promise.resolve();

async function loadDrawings() {
  if (drawingsCache) return drawingsCache;
  try {
    drawingsCache = JSON.parse(await fs.readFile(DRAWINGS_FILE, 'utf8'));
  } catch {
    drawingsCache = {};
  }
  return drawingsCache;
}

function persistDrawings() {
  // Grava em fila (uma escrita por vez) e de forma atômica (arquivo temporário + rename).
  writeChain = writeChain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = DRAWINGS_FILE + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(drawingsCache, null, 2));
    await fs.rename(tmp, DRAWINGS_FILE);
  }).catch((e) => console.error('[drawings] erro ao gravar:', e.message));
  return writeChain;
}

app.get('/api/drawings', async (_req, res) => {
  res.json(await loadDrawings());
});

app.put('/api/drawings/:ticker', async (req, res) => {
  const drawings = req.body;
  if (!Array.isArray(drawings)) return res.status(400).json({ error: 'esperado um array' });
  const all = await loadDrawings();
  if (drawings.length) all[req.params.ticker] = drawings;
  else delete all[req.params.ticker];
  await persistDrawings();
  res.json({ ok: true, count: drawings.length });
});

// ---------- preferências (favoritos de desenho etc.) em data/prefs.json ----------
const PREFS_FILE = path.join(DATA_DIR, 'prefs.json');
let prefsCache = null;

app.get('/api/prefs', async (_req, res) => {
  if (!prefsCache) {
    try { prefsCache = JSON.parse(await fs.readFile(PREFS_FILE, 'utf8')); } catch { prefsCache = {}; }
  }
  res.json(prefsCache);
});

app.put('/api/prefs/:key', async (req, res) => {
  if (!prefsCache) {
    try { prefsCache = JSON.parse(await fs.readFile(PREFS_FILE, 'utf8')); } catch { prefsCache = {}; }
  }
  prefsCache[req.params.key] = req.body?.value;
  writeChain = writeChain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(PREFS_FILE + '.tmp', JSON.stringify(prefsCache, null, 2));
    await fs.rename(PREFS_FILE + '.tmp', PREFS_FILE);
  }).catch((e) => console.error('[prefs] erro ao gravar:', e.message));
  await writeChain;
  res.json({ ok: true });
});

// ---------- tempo real ----------
// Um watcher por (símbolo, timeframe), compartilhado entre todas as abas abertas.
const streams = new Map(); // key -> { clients:Set, watcher, stopped }

function startStream(key, symbol, timeframe) {
  const entry = { clients: new Set(), watcher: null, stopped: false };
  streams.set(key, entry);

  const run = async () => {
    if (entry.stopped) return;
    try {
      entry.watcher = await watchCandles({ symbol, timeframe, count: 2, credentials, timeoutMs: 30_000 }, {
        onData(candles) {
          const msg = JSON.stringify({ type: 'bars', key, bars: candles.map(toKLine) });
          for (const ws of entry.clients) if (ws.readyState === 1) ws.send(msg);
        },
        onError(err) { console.error(`[stream ${key}]`, err.code ?? '', err.message); },
      });
      console.log(`[stream] ON  ${key}`);
      await entry.watcher.closed;
    } catch (e) {
      console.error(`[stream ${key}] falhou ao iniciar:`, e.code ?? '', e.message);
    }
    // Reconecta sozinho se alguém ainda estiver assistindo.
    if (!entry.stopped && entry.clients.size > 0) {
      console.log(`[stream] reconectando ${key} em 3s...`);
      setTimeout(run, 3000);
    }
  };
  run();
  return entry;
}

function subscribe(ws, symbol, timeframe) {
  const key = `${symbol}|${timeframe}`;
  const entry = streams.get(key) ?? startStream(key, symbol, timeframe);
  entry.clients.add(ws);
  ws.subs.add(key);
}

function unsubscribe(ws, key) {
  ws.subs.delete(key);
  const entry = streams.get(key);
  if (!entry) return;
  entry.clients.delete(ws);
  if (entry.clients.size === 0) {
    entry.stopped = true;
    streams.delete(key);
    entry.watcher?.stop();
    console.log(`[stream] OFF ${key}`);
  }
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.subs = new Set();
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    try {
      if (msg.type === 'subscribe') subscribe(ws, String(msg.symbol), checkTf(String(msg.tf)));
      if (msg.type === 'unsubscribe') unsubscribe(ws, `${msg.symbol}|${msg.tf}`);
    } catch (e) {
      ws.send(JSON.stringify({ type: 'error', message: e.message }));
    }
  });
  ws.on('close', () => { for (const key of [...ws.subs]) unsubscribe(ws, key); });
});

server.listen(PORT, () => {
  console.log(`\nKLineChart Pro + TradingView rodando em http://localhost:${PORT}`);
  console.log(credentials ? 'Usando sua conta TradingView (cookies do .env).' : 'Modo anônimo (sem conta TradingView).');
});
