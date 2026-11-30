let state = {
  data: [],
  byId: new Map(),
  rows: [],
  index: [],
  indexStatus: 'idle', // 'idle' | 'loading' | 'ok' | 'failed'
  dataManifest: null,
  dataVersion: null,
  searchIndexById: new Map(),
  searchIndexStatus: 'idle', // 'idle' | 'loading' | 'ok' | 'failed'
  searchIndexChunkStatus: {},
  searchIndexPending: false,
  deepPending: false,
  deepResolved: false,
  filtersCollapsed: false,
  chunkMeta: null,     // { total, chunkSize, chunks }
  chunkStatus: {},     // i -> 'pending' | 'loading' | 'ok' | 'failed'
  filtered: [],
  activeId: null,
  activeTab: 'list',
  lang: 'ar',
  filter: 'all',
  showFav: false,
  favorites: new Set(),
  query: '',
  lightTheme: false,
  sortMode: 'default',
  vScroll: {
    itemHeight: 64,
    overscan: 8,
    startIndex: 0,
    endIndex: 0,
    rafScheduled: false,
    pageLoaded: 1
  }
};

const $ = (id) => document.getElementById(id);

function getTx(id) {
  const n = normalizeId(id);
  return state.byId.get(n);
}


function normalizeId(id) {
  let n = typeof id === 'number' ? id : parseInt(id, 10);
  if (!Number.isInteger(n)) return n;
  const aliases = state.dataManifest && state.dataManifest.transmitterIdAliases;
  if (!aliases || typeof aliases !== 'object') return n;
  const seen = new Set();
  while (Object.prototype.hasOwnProperty.call(aliases, String(n)) && !seen.has(n)) {
    seen.add(n);
    n = parseInt(aliases[String(n)], 10);
    if (!Number.isInteger(n)) break;
  }
  return n;
}

function remapLegacyTransmitterIds() {
  try {
    state.favorites = new Set([...state.favorites].map(normalizeId).filter(Number.isInteger));
    localStorage.setItem('rijal_favorites', JSON.stringify([...state.favorites]));
    const stored = parseInt(localStorage.getItem('rijal_lastId'), 10);
    if (Number.isInteger(stored)) {
      const resolved = normalizeId(stored);
      if (resolved !== stored) localStorage.setItem('rijal_lastId', String(resolved));
    }
  } catch (e) {}
}

function classifyStatusStyle() {
  return 'unknown';
}

function toViewModel(entry) {
  const full = state.byId.get(entry.id);
  if (full) return full;
  return {
    id: entry.id,
    name: entry.n || '',
    arabicName: '',
    shiaStatus: entry.sh || '',
    sunniStatus: entry.su || '',
    shiaStatusStyle: entry.ss || '',
    sunniStatusStyle: entry.us || '',
    _light: true,
    _sourcesCount: Number.isInteger(entry.rc) ? entry.rc : (entry.sc || 0),
    ec: Number(entry.ec || 0), kc: Number(entry.kc || 0),
    nc: Number(entry.nc || 0), lc: Number(entry.lc || 0)
  };
}

function rebuildRows() {
  if (state.index.length) {
    state.rows = state.index.map(toViewModel);
  } else {
    state.rows = state.data.slice();
  }
}

async function loadTransmitterIndex() {
  state.indexStatus = 'loading';
  try {
    const manifest = await loadDataManifest();
    const meta = state.chunkMeta || await fetchJsonRetry(manifestResourceUrl('transmittersMeta', 'transmitters/meta.json'), 3);
    if (!meta || !Number.isInteger(meta.chunks) || !Number.isInteger(meta.total) || !Number.isInteger(meta.chunkSize)) {
      throw new Error('transmitter index metadata is invalid');
    }
    state.indexMeta = meta;
    state.chunkMeta = meta;
    const firstUrl = manifestResourceUrl('transmitterIndexes', 'transmitters/index-{id}.json', 0);
    const first = await fetchJsonRetry(firstUrl, 3);
    if (!Array.isArray(first)) throw new Error('first transmitter index chunk is not an array');
    if (first.length > meta.chunkSize || first.length > meta.total) throw new Error('first transmitter index chunk exceeds metadata');
    state.index = first;
    state.indexStatus = 'ok';
    rebuildRows();
  } catch (e) {
    state.index = [];
    state.indexStatus = 'failed';
    console.warn('Transmitter index unavailable, falling back to chunked data:', e && e.message);
  }
  rebuildRows();
  return state.indexStatus === 'ok';
}

const _indexChunkPromises = new Map();
async function loadTransmitterIndexChunk(i) {
  if (_indexChunkPromises.has(i)) return _indexChunkPromises.get(i);
  const p = (async () => {
    const part = await fetchJsonRetry(manifestResourceUrl('transmitterIndexes', 'transmitters/index-{id}.json', i), 3);
    if (!Array.isArray(part)) throw new Error('invalid transmitter index chunk '+i);
    const start = i * state.indexMeta.chunkSize;
    state.index.splice(start, part.length, ...part);
    rebuildRows(); updateStats();
    return part;
  })().finally(() => _indexChunkPromises.delete(i));
  _indexChunkPromises.set(i,p); return p;
}
let _indexPromise = null;
async function ensureAllIndexChunks() {
  if (_indexPromise) return _indexPromise;
  const meta = state.indexMeta;
  if (!meta || state.index.length >= meta.total) return;
  _indexPromise = (async () => {
    for (let i = Math.ceil(state.index.length / meta.chunkSize); i < meta.chunks; i++) {
      await loadTransmitterIndexChunk(i);
    }
  })().finally(() => { _indexPromise = null; });
  return _indexPromise;
}

const _searchIndexChunkPromises = new Map();
async function loadTransmitterSearchIndexChunk(i) {
  if (state.searchIndexChunkStatus[i] === 'ok') return true;
  if (_searchIndexChunkPromises.has(i)) return _searchIndexChunkPromises.get(i);
  state.searchIndexChunkStatus[i] = 'loading';
  const promise = (async () => {
    const part = await fetchJsonRetry(
      manifestResourceUrl('transmitterSearchIndexes', 'transmitters/search-{id}.json', i), 3
    );
    if (!Array.isArray(part)) throw new Error('invalid full-text search index chunk ' + i);
    for (const entry of part) {
      if (!entry || !Number.isInteger(entry.id) || typeof entry.t !== 'string') {
        throw new Error('malformed full-text search index entry in chunk ' + i);
      }
    }
    const expectedIds = state.index.slice(i * state.indexMeta.chunkSize, i * state.indexMeta.chunkSize + part.length).map(x => x.id);
    if (expectedIds.length !== part.length || expectedIds.some((id, pos) => id !== part[pos].id)) {
      throw new Error('search index IDs/order differ from compact index in chunk ' + i);
    }
    for (const entry of part) state.searchIndexById.set(entry.id, entry.t);
    state.searchIndexChunkStatus[i] = 'ok';
    return true;
  })().catch(error => {
    state.searchIndexChunkStatus[i] = 'failed';
    throw error;
  }).finally(() => _searchIndexChunkPromises.delete(i));
  _searchIndexChunkPromises.set(i, promise);
  return promise;
}

let _allSearchIndexPromise = null;
async function ensureAllSearchIndexChunks() {
  if (state.searchIndexStatus === 'ok' && state.searchIndexById.size === state.indexMeta.total) return;
  if (_allSearchIndexPromise) return _allSearchIndexPromise;
  const meta = state.indexMeta;
  if (!meta || state.index.length < meta.total) throw new Error('compact transmitter index is incomplete');
  state.searchIndexStatus = 'loading';
  _allSearchIndexPromise = (async () => {
    const queue = [];
    for (let i = 0; i < meta.chunks; i++) if (state.searchIndexChunkStatus[i] !== 'ok') queue.push(i);
    const worker = async () => {
      while (queue.length) {
        const i = queue.shift();
        await loadTransmitterSearchIndexChunk(i);
      }
    };
    const workers = [];
    for (let i = 0; i < Math.min(CHUNK_CONCURRENCY, queue.length); i++) workers.push(worker());
    await Promise.all(workers);
    if (state.searchIndexById.size !== meta.total) {
      throw new Error('full-text search index size does not match transmitter total');
    }
    state.searchIndexStatus = 'ok';
  })().catch(error => {
    state.searchIndexStatus = 'failed';
    throw error;
  }).finally(() => { _allSearchIndexPromise = null; });
  return _allSearchIndexPromise;
}

function wholeBaseAvailable() {
  return state.indexStatus === 'ok' || allTransmittersLoaded();
}

let _deepPromise = null;

function deepChunksLeft() {
  const meta = state.chunkMeta;
  if (!meta) return 0;
  let n = 0;
  for (let i = 0; i < meta.chunks; i++) if (state.chunkStatus[i] !== 'ok') n++;
  return n;
}

function updateDeepStatus() {
  const el = $('deepStatus');
  if (!el) return;
  const relevant = state.deepPending || state.indexStatus === 'failed' || state.indexSearchPending ||
    state.searchIndexPending || (state.searchIndexStatus === 'failed' && !!state.query.trim());
  const left = deepChunksLeft();
  if (state.indexSearchPending) { el.hidden=false; el.dataset.state='pending'; el.textContent='جارٍ تحميل فهرس القائمة لإكمال نتائج البحث…'; return; }
  if (state.searchIndexPending) { el.hidden=false; el.dataset.state='pending'; el.textContent='جارٍ تحميل فهرس البحث الكامل للرواة…'; return; }
  if (state.searchIndexStatus === 'failed' && state.query.trim()) {
    el.hidden = false; el.dataset.state = 'error';
    el.textContent = 'تعذر تحميل فهرس البحث الكامل؛ لم تُعرض نتائج جزئية حتى لا تظهر على أنها نتائج كاملة. ';
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = 'إعادة البحث';
    btn.addEventListener('click', () => { state.searchIndexStatus = 'idle'; state.searchIndexPending = false; computeFiltered(); renderTransmitterList({ keepPos: true }); });
    el.appendChild(btn);
    return;
  }
  if (!relevant || left === 0) {
    if (state.indexStatus === 'ok' && needsDeepData() && state.deepResolved) {
      el.hidden = false;
      el.dataset.state = 'done';
      el.textContent = t('deepDone');
    } else {
      el.hidden = true;
      el.textContent = '';
      delete el.dataset.state;
    }
    return;
  }
  el.hidden = false;
  if (state.indexStatus === 'failed') {
    el.dataset.state = left ? 'pending' : 'done';
    el.textContent = left ? t('deepPending', left) : t('deepDone');
    return;
  }
  el.dataset.state = 'pending';
  el.textContent = t('deepPending', left);
}

function ensureDeepData() {
  if (allTransmittersLoaded()) { state.deepResolved = true; updateDeepStatus(); return Promise.resolve(); }
  if (_deepPromise) return _deepPromise;
  updateDeepStatus();
  _deepPromise = (async () => {
    try {
      await ensureAllTransmittersLoaded();
      state.deepResolved = true;
    } catch (e) {
      state.deepResolved = false;
    } finally {
      _deepPromise = null;
      updateDeepStatus();
      renderDeepRetryIfNeeded();
    }
  })();
  return _deepPromise;
}

function renderDeepRetryIfNeeded() {
  const el = $('deepStatus');
  if (!el || el.hidden) return;
  const failed = failedChunks();
  if (!failed.length) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = t('deepRetry');
  btn.addEventListener('click', () => {
    btn.disabled = true;
    failed.forEach(i => { state.chunkStatus[i] = 'pending'; });
    Promise.all(failed.map(loadTransmitterChunk))
      .catch(() => {})
      .finally(() => {
        if (!failedChunks().length) state.deepResolved = true;
        updateDeepStatus();
        renderDeepRetryIfNeeded();
        renderTransmitterList({ keepPos: true });
      });
  });
  el.appendChild(document.createTextNode(' '));
  el.appendChild(btn);
}

function getRow(id) {
  const n = normalizeId(id);
  const full = state.byId.get(n);
  if (full) return full;
  if (state.index.length) {
    const light = state.index.find(e => e.id === n);
    if (light) return toViewModel(light);
  }
  return undefined;
}

async function ensureFullTx(id) {
  const n = normalizeId(id);
  const cached = state.byId.get(n);
  if (cached) return cached;
  const i = transmitterChunkForId(n);
  if (i < 0) return undefined;
  await loadTransmitterChunk(i);
  return state.byId.get(n);
}

function applyFiltersCollapsed() {
  const sidebarTop = document.querySelector('.sidebar-top');
  const sidebar = $('sidebar');
  const c = !!state.filtersCollapsed;
  if (sidebarTop) sidebarTop.classList.toggle('collapsed', c);
  if (sidebar) sidebar.classList.toggle('filters-collapsed', c);
  const label = $('collapseLabel');
  if (label) label.textContent = c ? t('filtersShowLabel') : t('filtersLabel');
}

function addTransmitters(list) {
  if (!Array.isArray(list) || !list.length) return 0;
  let added = 0;
  let needSort = false;
  const lastId = state.data.length ? state.data[state.data.length - 1].id : -1;
  for (const tx of list) {
    if (!tx || typeof tx.id !== 'number' || state.byId.has(tx.id)) continue;
    state.byId.set(tx.id, tx);
    state.data.push(tx);
    if (tx.id < lastId) needSort = true;
    added++;
  }
  if (needSort) state.data.sort((a, b) => a.id - b.id);
  if (added) rebuildRows();
  return added;
}
const t = (key, ...args) => {
  const dict = i18n.ar;
  let fn = dict[key];
  return typeof fn === 'function' ? fn(...args) : fn;
};

function saveSettings() {
  try {
    localStorage.setItem('rijal_favorites', JSON.stringify([...state.favorites]));
    localStorage.setItem('rijal_lastId', state.activeId ?? '');
  } catch(e) {}
}

function setActiveTab(tab) {
  const showDetail = tab === 'detail';
  state.activeTab = showDetail ? 'detail' : 'list';

  const sidebar = $('sidebar');
  const content = $('content');
  // Let responsive CSS classes control visibility. Inline !important values
  // left behind by a previous selection otherwise override tab changes/resizes.
  if (sidebar) {
    sidebar.style.removeProperty('display');
    sidebar.classList.toggle('tab-active', !showDetail);
  }
  if (content) {
    content.style.removeProperty('display');
    content.classList.toggle('tab-active', showDetail);
  }

  const listTab = $('tabTransmitters');
  const detailTab = $('tabDetail');
  if (listTab) {
    listTab.classList.toggle('active', !showDetail);
    listTab.setAttribute('aria-selected', showDetail ? 'false' : 'true');
  }
  if (detailTab) {
    detailTab.classList.toggle('active', showDetail);
    detailTab.setAttribute('aria-selected', showDetail ? 'true' : 'false');
  }
}

function setDetailOpen(isOpen) {
  const open = !!isOpen;
  const welcome = $('welcome');
  const detailView = $('detailView');
  document.body.classList.toggle('detail-open', open);

  if (welcome) welcome.style.setProperty('display', open ? 'none' : 'flex', 'important');
  if (detailView) detailView.style.setProperty('display', open ? 'block' : 'none', 'important');

  if (window.innerWidth <= 768) {
    setActiveTab(open ? 'detail' : 'list');
    if (open) {
      const content = $('content');
      if (content) content.scrollTop = 0;
    }
  }
}

function loadSettings() {
  try {
    state.lang = 'ar';
    state.filtersCollapsed = localStorage.getItem('rijal_filters_collapsed_v2') === '1';
    const favs = JSON.parse(localStorage.getItem('rijal_favorites') || '[]');
    state.favorites = new Set(favs);
  } catch(e) {}
}

function toast(msg) {
  const w = $('toastWrap');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  w.appendChild(el);
  setTimeout(() => el.remove(), 2900);
}

