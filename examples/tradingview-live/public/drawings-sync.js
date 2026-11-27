// Ponte entre o gráfico e os arquivos do servidor (data/drawings.json e data/prefs.json).
// - Ao abrir: baixa desenhos e favoritos do servidor e coloca no localStorage,
//   de onde o KLineChart Pro carrega.
// - Durante o uso: o gráfico avisa cada mudança (onDrawingsChange / onFavoriteToolsChange)
//   e aqui ela é gravada no servidor.
(function () {
  const PREFIX = 'kline-tv';
  const pending = new Map(); // ticker -> timer (agrupa rajadas de mudanças)

  async function preload() {
    const result = { favoriteTools: undefined };
    try {
      const all = await (await fetch('/api/drawings')).json();
      localStorage.setItem(`${PREFIX}:drawings`, JSON.stringify(all));
    } catch (e) {
      console.warn('[desenhos] não consegui carregar do servidor, usando cópia local', e);
    }
    try {
      const prefs = await (await fetch('/api/prefs')).json();
      if (Array.isArray(prefs.favoriteTools)) {
        localStorage.setItem(`${PREFIX}:favoriteTools`, JSON.stringify(prefs.favoriteTools));
        result.favoriteTools = prefs.favoriteTools;
      }
    } catch { /* usa o que estiver no navegador */ }
    return result;
  }

  function onDrawingsChange(ticker, drawings) {
    clearTimeout(pending.get(ticker));
    pending.set(ticker, setTimeout(() => {
      pending.delete(ticker);
      fetch(`/api/drawings/${encodeURIComponent(ticker)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(drawings),
        keepalive: true,
      }).catch((e) => console.error('[desenhos] falha ao salvar no servidor', e));
    }, 150));
  }

  function onFavoriteToolsChange(tools) {
    fetch('/api/prefs/favoriteTools', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: tools }),
    }).catch((e) => console.error('[favoritos] falha ao salvar no servidor', e));
  }

  window.DrawingSync = { PREFIX, preload, onDrawingsChange, onFavoriteToolsChange };
})();
