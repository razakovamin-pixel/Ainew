function normalizeSearchText(s) {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىی]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/(^|\s)ابن(?=\s|$)/g, '$1بن')
    .replace(/(^|\s)عبد\s+(?=\S)/g, '$1عبد')
    .replace(/[‘’ʻʼʿʾ`']/g, '')
    .replace(/([a-z])\1+/g, '$1');
}

function getSourcesArray(tx) {
  if (Array.isArray(tx.sources)) return tx.sources;
  if (typeof tx.sources === 'string' && tx.sources.trim()) {
    return tx.sources.split(',').map(s => s.trim()).filter(Boolean);
  }
  return [];
}

function sourcesCount(tx) {
  if (tx._light) return tx._sourcesCount || 0;
  return getSourcesArray(tx).length;
}

function needsDeepData() { return false; }

function matchesRijalFilter(tx, filter) {
  const compact = !!tx._light;
  const count = (fullField, compactField) => {
    if (compact) return Number(tx[compactField] || 0);
    const value = tx[fullField];
    return Array.isArray(value) ? value.length : 0;
  };
  switch (filter) {
    case 'evaluations': return count('evaluations', 'ec') > 0;
    case 'kunya': return count('kunya', 'kc') > 0;
    case 'nisba': return count('nisba', 'nc') > 0;
    case 'laqab': return count('laqab', 'lc') > 0;
    case 'all':
    default: return true;
  }
}

function computeFiltered() {
  const requiresFullIndex = !!state.query.trim() || state.filter !== 'all' || state.sortMode !== 'default' || state.showFav;
  const queryText = state.query.trim();
  if (requiresFullIndex && state.indexMeta && state.index.length < state.indexMeta.total) {
    state.filtered = [];
    state.indexSearchPending = true;
    ensureAllIndexChunks().then(async () => {
      if (queryText) await ensureAllSearchIndexChunks();
      state.indexSearchPending = false;
      state.searchIndexPending = false;
      renderTransmitterList({keepPos:true});
    }).catch(e => {
      state.indexSearchPending = false;
      if (queryText && state.searchIndexStatus !== 'ok') state.searchIndexStatus = 'failed';
      else state.indexStatus = 'failed';
      console.warn('Could not load complete transmitter/search index',e); updateDeepStatus();
    });
    updateDeepStatus(); return;
  }
  state.indexSearchPending = false;
  const q = normalizeSearchText(queryText);
  if (q && state.searchIndexStatus === 'failed') {
    state.filtered = [];
    state.searchIndexPending = false;
    updateDeepStatus();
    return;
  }
  if (q && state.searchIndexStatus !== 'ok') {
    state.filtered = [];
    state.searchIndexPending = true;
    ensureAllSearchIndexChunks().then(() => {
      state.searchIndexPending = false;
      renderTransmitterList({keepPos:true});
    }).catch(e => {
      state.searchIndexPending = false;
      state.searchIndexStatus = 'failed';
      console.warn('Could not load complete full-text search index', e);
      updateDeepStatus();
      renderTransmitterList({keepPos:true});
    });
    updateDeepStatus(); return;
  }
  state.searchIndexPending = false;
  const qTokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const fav = state.showFav;
  const filter = state.filter;
  state.deepPending = false;

  const rows = state.rows.length ? state.rows : state.data;
  const arr = rows.filter(tx => {
    if (fav && !state.favorites.has(tx.id)) return false;

    if (!matchesRijalFilter(tx, filter)) return false;

    if (q) {
      const longText = state.searchIndexById.get(tx.id);
      if (typeof longText !== 'string') return false;
      const blob = normalizeSearchText([
        tx.name, '#' + tx.id, String(tx.id + 1), longText
      ].join(' \u0000 '));
      for (let i = 0; i < qTokens.length; i++) if (!blob.includes(qTokens[i])) return false;
    }

    return true;
  });

  if (qTokens.length && (!state.sortMode || state.sortMode === 'default')) {
    const nameHit = tx => {
      const nm = normalizeSearchText(tx.name || '');
      return qTokens.every(w => nm.includes(w));
    };
    const hits = [], rest = [];
    for (const tx of arr) (nameHit(tx) ? hits : rest).push(tx);
    state.filtered = hits.concat(rest);
  } else {
    state.filtered = arr;
  }

  if (state.sortMode && state.sortMode !== 'default') {
    state.filtered = [...state.filtered];
    if (state.sortMode === 'name-az') {
      state.filtered.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    } else if (state.sortMode === 'name-za') {
      state.filtered.sort((a, b) => (b.name || '').localeCompare(a.name || '', 'ar'));
    } else if (state.sortMode === 'sources-desc') {
      state.filtered.sort((a, b) => sourcesCount(b) - sourcesCount(a));
    }
  }

  if (state.deepPending) ensureDeepData();
  updateDeepStatus();
}

