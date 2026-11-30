let _hlRegex = null;
let _hlQuery = '';
function buildHlRegex() {
  if (state.query === _hlQuery) return _hlRegex;
  _hlQuery = state.query;
  if (!state.query) { _hlRegex = null; return null; }
  let q = state.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  q = q
    .replace(/[اأإآٱ]/g, '[اأإآٱ]')
    .replace(/[هة]/g, '[هة]')
    .replace(/[يىی]/g, '[يىی]');
  _hlRegex = new RegExp(q, 'gi');
  return _hlRegex;
}
function appendHighlightedText(parent, value) {
  const text = String(value || '');
  const re = buildHlRegex();
  if (!re || !text) { parent.textContent = text; return; }
  re.lastIndex = 0;
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    if (match.index > last) parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    const mark = document.createElement('mark');
    mark.textContent = match[0];
    parent.appendChild(mark);
    last = match.index + match[0].length;
    if (!match[0].length) re.lastIndex++;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

function buildTxItem(tx) {
  const li = document.createElement('li');
  li.className = 'tx-item' + (tx.id === state.activeId ? ' active' : '');
  li.setAttribute('role', 'option');
  li.setAttribute('aria-selected', tx.id === state.activeId);
  li.dataset.id = tx.id;

  const isFav = state.favorites.has(tx.id);
  let displayName, displaySub;
  displayName = tx.name;
  displaySub = '';

  const nameEl = document.createElement('div');
  nameEl.className = 'tx-name';
  appendHighlightedText(nameEl, displayName);
  const subEl = document.createElement('div');
  subEl.className = 'tx-arabic';
  appendHighlightedText(subEl, displaySub);
  const metaEl = document.createElement('div');
  metaEl.className = 'tx-meta';
  const idEl = document.createElement('span');
  idEl.className = 'tx-id';
  idEl.textContent = `#${(tx.id + 1).toLocaleString('ar')}`;
  metaEl.appendChild(idEl);
  li.append(nameEl, subEl, metaEl);
  if (isFav) {
    const favEl = document.createElement('span');
    favEl.className = 'tx-fav';
    favEl.textContent = '★';
    li.appendChild(favEl);
  }

  li.addEventListener('click', () => {
    // selectTransmitter handles opening the detail tab on narrow screens.
    selectTransmitter(tx.id);
  });

  return li;
}

function refreshTxItemInList(id) {
  const tx = getRow(id);
  if (!tx) return;
  const list = $('txList');
  if (!list) return;
  const oldItem = list.querySelector(`.tx-item[data-id="${id}"]`);
  if (!oldItem) return;
  const fresh = buildTxItem(tx);
  fresh.classList.toggle('active', tx.id === state.activeId);
  fresh.setAttribute('aria-selected', tx.id === state.activeId);
  oldItem.replaceWith(fresh);
}

const PAGE_SIZE = 40;

function renderTransmitterList(opts) {
  const keepPos = !!(opts && opts.keepPos);
  computeFiltered();
  updateStats();

  const viewport = $('txListViewport');
  const list = $('txList');
  const topSpacer = $('txListTopSpacer');
  const bottomSpacer = $('txListBottomSpacer');

  topSpacer.style.height = '0px';
  bottomSpacer.style.height = '0px';

  if (state.filtered.length === 0) {
    if (!keepPos) viewport.scrollTop = 0;
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    const message = document.createElement('p');
    message.textContent = state.showFav ? t('noFav') : (!state.rows.length && !state.query && state.filter === 'all' ? t('loadingTitle') : t('notFound'));
    empty.appendChild(message);
    list.replaceChildren(empty);
    if (_scrollObserver) { _scrollObserver.disconnect(); _scrollObserver = null; }
    if (_sentinel) { _sentinel = null; }
    return;
  }

  if (keepPos) {
    const shown = Math.min(state.filtered.length, Math.max(1, state.vScroll.pageLoaded) * PAGE_SIZE);
    const rendered = list.querySelectorAll('.tx-item');
    let same = rendered.length === shown;
    if (same) {
      for (let i = 0; i < shown; i++) {
        if (+rendered[i].dataset.id !== state.filtered[i].id) { same = false; break; }
      }
    }
    if (!same) {
      const prevTop = viewport.scrollTop;
      list.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < shown; i++) frag.appendChild(buildTxItem(state.filtered[i]));
      list.appendChild(frag);
      viewport.scrollTop = prevTop;
    }
    _sentinel = null;
    setupInfiniteScroll();
    return;
  }

  viewport.scrollTop = 0;
  state.vScroll.pageLoaded = 1;

  list.innerHTML = '';
  const frag = document.createDocumentFragment();
  const end = Math.min(PAGE_SIZE, state.filtered.length);
  for (let i = 0; i < end; i++) {
    frag.appendChild(buildTxItem(state.filtered[i]));
  }
  list.appendChild(frag);

  setupInfiniteScroll();
}

let _scrollObserver = null;
let _sentinel = null;
let _scrollFallback = false;

function setupInfiniteScroll() {
  if (_scrollObserver) { _scrollObserver.disconnect(); _scrollObserver = null; }
  if (_sentinel) { _sentinel.remove(); _sentinel = null; }
  document.querySelectorAll('#txList > li[data-sentinel]').forEach(n => n.remove());

  const renderedCount = $('txList').querySelectorAll('.tx-item').length;
  if (state.filtered.length <= renderedCount) return;

  const list = $('txList');
  const viewport = $('txListViewport');

  _sentinel = document.createElement('li');
  _sentinel.setAttribute('data-sentinel', '1');
  _sentinel.style.cssText = 'height:1px;pointer-events:none;list-style:none;';
  list.appendChild(_sentinel);

  if (typeof IntersectionObserver !== 'function') {
    _sentinel.remove();
    _sentinel = null;
    _scrollFallback = true;
    loadNextPage().catch(() => {});
    return;
  }
  _scrollFallback = false;

  _scrollObserver = new IntersectionObserver((entries) => {
    if (!entries[0].isIntersecting) return;
    loadNextPage();
  }, { root: viewport, rootMargin: '200px' });

  _scrollObserver.observe(_sentinel);
}

let _loadingNextTxChunk = false;

async function loadNextPage() {
  const list = $('txList');
  const vs = state.vScroll;
  const start = vs.pageLoaded * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, state.filtered.length);

  if (start >= state.filtered.length) {
    if (state.indexMeta && state.index.length < state.indexMeta.total && !state.query && state.filter === 'all' && !state.showFav && state.sortMode === 'default') {
      const i = Math.floor(state.index.length / state.indexMeta.chunkSize);
      try { await loadTransmitterIndexChunk(i); renderTransmitterList({keepPos:true}); } catch(e) { console.warn('Failed to load index page',e); }
      return;
    }
    if (state.indexStatus !== 'ok' && !allTransmittersLoaded() && !state.query && state.filter === 'all' && !state.showFav && !_loadingNextTxChunk) {
      const meta = state.chunkMeta;
      let next = null;
      for (let i = 1; meta && i < meta.chunks; i++) { if (state.chunkStatus[i] !== 'ok') { next = i; break; } }
      if (next !== null) {
        _loadingNextTxChunk = true;
        try {
          const ok = await loadTransmitterChunk(next);
          if (ok) renderTransmitterList({ keepPos: true });
          else {
            showChunkRetryBar();
            if (_scrollObserver) { _scrollObserver.disconnect(); _scrollObserver = null; }
            if (_sentinel) { _sentinel.remove(); _sentinel = null; }
          }
        } finally { _loadingNextTxChunk = false; }
        return;
      }
    }
    if (_scrollObserver) { _scrollObserver.disconnect(); _scrollObserver = null; }
    if (_sentinel) { _sentinel.remove(); _sentinel = null; }
    return;
  }

  vs.pageLoaded++;
  const frag = document.createDocumentFragment();
  for (let i = start; i < end; i++) frag.appendChild(buildTxItem(state.filtered[i]));
  if (_sentinel && _sentinel.parentNode === list) list.insertBefore(frag, _sentinel); else list.appendChild(frag);
}

function renderVisibleSlice(forceReset) {
}

function onTxListScroll() {
  if (!_scrollFallback) return;
  const viewport = $('txListViewport');
  const list = $('txList');
  if (!viewport || !list) return;
  const rendered = list.querySelectorAll('.tx-item').length;
  if (rendered >= state.filtered.length) return;
  const remaining = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
  if (remaining < 400) loadNextPage().catch(() => {});
}

function isFavorite(id) {
  return state.favorites.has(typeof id === 'number' ? id : parseInt(id, 10));
}

function persistFavorites() {
  try { localStorage.setItem('rijal_favorites', JSON.stringify([...state.favorites])); } catch (e) {}
}

function toggleFavorite(id) {
  const n = typeof id === 'number' ? id : parseInt(id, 10);
  if (Number.isNaN(n)) return false;
  const nowFav = !state.favorites.has(n);
  if (nowFav) state.favorites.add(n); else state.favorites.delete(n);
  persistFavorites();
  refreshTxItemInList(n);
  updateFavUi(n);
  toast(nowFav ? t('addedFav') : t('removedFav'));
  if (state.showFav) renderTransmitterList({ keepPos: true });
  else updateStats();
  return nowFav;
}

async function ensureFavoritesLoaded() {
  if (!state.favorites.size) return;
  const meta = state.chunkMeta;
  if (!meta || !meta.chunkSize) return;
  const needed = new Set();
  state.favorites.forEach(id => needed.add(Math.floor(id / meta.chunkSize)));
  await Promise.all([...needed]
    .filter(i => state.chunkStatus[i] !== 'ok')
    .map(i => loadTransmitterChunk(i)));
  if (failedChunks().length) showChunkRetryBar();
}

function updateFavUi(id) {
  const btn = $('detFavBtn');
  if (btn) {
    const on = id !== undefined && id !== null && isFavorite(id);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('title', on ? t('favRemove') : t('favAdd'));
    btn.setAttribute('aria-label', on ? t('favRemove') : t('favAdd'));
  }
  const favBtn = $('btnShowFav');
  if (favBtn) favBtn.setAttribute('aria-pressed', state.showFav ? 'true' : 'false');
  const favCount = $('favCountLabel');
  if (favCount) {
    favCount.textContent = state.favorites.size ? t('favCount', state.favorites.size) : t('favLabel');
  }
}

function updateStats() {
  const total = (state.chunkMeta && Number(state.chunkMeta.total)) || state.index.length || state.rows.length;
  // With no filter active the list is merely paged in, so show the real total
  // rather than the number of index chunks loaded so far (e.g. "250 of 9,542").
  const unfiltered = !state.query.trim() && state.filter === 'all' && !state.showFav;
  const n = unfiltered ? total : state.filtered.length;
  $('statsCount').textContent = t('statsOf', n, total);

  $('wsTotalNum').textContent = total;
  const reviewCount = state.chunkMeta && Number.isFinite(state.chunkMeta.reviewRequiredCount)
    ? state.chunkMeta.reviewRequiredCount
    : total;
  $('wsReviewNum').textContent = reviewCount.toLocaleString('ar');
}

