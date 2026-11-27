// Datafeed do KLineChart Pro que fala com o servidor local (server.mjs).
// Histórico: GET /api/history   |   Tempo real: WebSocket /ws
(function () {
  // Converte o período do KLineChart Pro para o timeframe do TradingView.
  function toTvTimeframe(p) {
    const m = p.multiplier;
    switch (p.timespan) {
      case 'second': return `${m}S`;
      case 'minute': return String(m);
      case 'hour': return String(m * 60);
      case 'day': return m === 1 ? 'D' : `${m}D`;
      case 'week': return m === 1 ? 'W' : `${m}W`;
      case 'month': return m === 1 ? 'M' : `${m}M`;
      case 'year': return `${12 * m}M`;
      default: return String(m);
    }
  }

  function setStatus(state, text) {
    const el = document.getElementById('status');
    if (!el) return;
    el.className = state;
    document.getElementById('status-text').textContent = text;
  }

  class TradingViewDatafeed {
    constructor() {
      this._subs = new Map();   // "SYMBOL|TF" -> callback
      this._connect();
    }

    // ---------- WebSocket com reconexão automática ----------
    _connect() {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      this._ws = new WebSocket(`${proto}://${location.host}/ws`);
      this._ws.onopen = () => {
        setStatus('on', 'ao vivo');
        for (const key of this._subs.keys()) this._send('subscribe', key);
      };
      this._ws.onclose = () => {
        setStatus('off', 'desconectado, tentando de novo...');
        setTimeout(() => this._connect(), 2000);
      };
      this._ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'bars') {
          const cb = this._subs.get(msg.key);
          if (cb) msg.bars.forEach((bar) => cb(bar));
        } else if (msg.type === 'error') {
          console.error('[servidor]', msg.message);
        }
      };
    }

    _send(type, key) {
      if (this._ws.readyState !== WebSocket.OPEN) return; // reenvia no onopen
      const [symbol, tf] = key.split('|');
      this._ws.send(JSON.stringify({ type, symbol, tf }));
    }

    // ---------- API usada pela página ----------
    async resolveSymbol(ticker) {
      try {
        const r = await fetch(`/api/symbol?symbol=${encodeURIComponent(ticker)}`);
        if (r.ok) return await r.json();
      } catch (e) { console.error(e); }
      return { ticker, shortName: ticker.split(':').pop(), pricePrecision: 2, volumePrecision: 0 };
    }

    // ---------- interface Datafeed do KLineChart Pro ----------
    async searchSymbols(search) {
      if (!search) return [];
      const r = await fetch(`/api/search?q=${encodeURIComponent(search)}`);
      return r.ok ? r.json() : [];
    }

    async getHistoryKLineData(symbol, period, from, to) {
      const tf = toTvTimeframe(period);
      const url = `/api/history?symbol=${encodeURIComponent(symbol.ticker)}&tf=${tf}`
        + `&from=${Math.floor(from / 1000)}&to=${Math.floor(to / 1000)}`;
      try {
        const r = await fetch(url);
        if (!r.ok) throw new Error((await r.json()).error);
        return await r.json();
      } catch (e) {
        console.error('[history]', e.message);
        return [];
      }
    }

    subscribe(symbol, period, callback) {
      const key = `${symbol.ticker}|${toTvTimeframe(period)}`;
      this._subs.set(key, callback);
      this._send('subscribe', key);
    }

    unsubscribe(symbol, period) {
      const key = `${symbol.ticker}|${toTvTimeframe(period)}`;
      this._subs.delete(key);
      this._send('unsubscribe', key);
    }
  }

  window.TradingViewDatafeed = TradingViewDatafeed;
})();
