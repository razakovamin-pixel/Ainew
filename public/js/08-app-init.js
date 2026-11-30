async function init() {
  loadSettings();
  applyLang();
  const loadingEl = $('loading');
  if (loadingEl) loadingEl.style.display = 'flex';

  try {
    const manifest = await loadDataManifest();
    state.chunkMeta = await fetchJsonRetry(manifestResourceUrl('transmittersMeta', 'transmitters/meta.json'), 3);
    const indexLoaded = await loadTransmitterIndex();
    if (!indexLoaded && !await loadTransmitterChunk(0)) {
      throw new Error('both compact index and first detail chunk are unavailable');
    }
  } catch (e) {
    console.error('Failed to load transmitters:', e);
    const el = $('loading');
    if (el) {
      const box = document.createElement('div');
      box.style.cssText = 'color:#fb7185;font-size:14px;text-align:center;padding:20px';
      el.replaceChildren(box);
      box.textContent = t('loadFailed');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = t('retryLabel');
      btn.style.cssText = 'display:block;margin:14px auto 0;padding:8px 16px;border-radius:10px;border:1px solid #475569;background:transparent;color:inherit;cursor:pointer;font:inherit;';
      btn.addEventListener('click', () => location.reload());
      box.appendChild(btn);
    }
    return;
  }

  renderTransmitterList();
  updateStats();

  state.transmittersReadyPromise = Promise.resolve();

  const loadingHideEl = $('loading');
  if (loadingHideEl) {
    loadingHideEl.classList.add('hidden');
    setTimeout(() => {
      loadingHideEl.style.display = 'none';
      document.body.classList.remove('app-intro');
    }, 280);
  }

  setDetailOpen(false);

  try {
    const storedLastId = parseInt(localStorage.getItem('rijal_lastId'));
    const lastId = normalizeId(storedLastId);
    if (!isNaN(lastId)) {
      ensureTransmitterLoaded(lastId).then(tx => {
        if (tx && state.activeId === null) selectTransmitter(lastId);
      }).catch(() => {});
    }
  } catch(e) {}

  if (window.innerWidth <= 768) {
    $('sidebar').classList.add('tab-active');
    $('content').classList.remove('tab-active');
  }

  initEvents();
  initNewPanelEvents();
  initExtras();

  const txViewport = $('txListViewport');
  if (txViewport) {
    txViewport.addEventListener('scroll', onTxListScroll, { passive: true });
  }
  let _resizeDebounce = null;
  window.addEventListener('resize', () => {
    clearTimeout(_resizeDebounce);
    _resizeDebounce = setTimeout(() => {
      setActiveTab(state.activeTab || 'list');
      renderVisibleSlice(true);
    }, 150);
  });
}

function initExtras() {
  applyFiltersCollapsed();
  $('btnCollapseFilters').addEventListener('click', () => {
    state.filtersCollapsed = !state.filtersCollapsed;
    applyFiltersCollapsed();
    try { localStorage.setItem('rijal_filters_collapsed_v2', state.filtersCollapsed ? '1' : '0'); } catch(e) {}
  });


  $('btnCopyCard').addEventListener('click', async () => {
    if (state.activeId === null) return;
    const tx = getTx(state.activeId);
    if (!tx) return;
    const text = [
      `${tx.name} (${tx.arabicName || ''})`,
      t('cardRecord', tx.id + 1),
      tx.bio ? `${t('cardBio')}: ${tx.bio}` : '',
      tx.originalBio || '',
      tx.analysis ? `${t('secAnalysisLabel')}: ${tx.analysis}` : '',
      ...(Array.isArray(tx.evaluations) ? tx.evaluations.map(ev => [ev.evaluationTerm, ev.originalText || ev.quotedText, ev.context].filter(Boolean).join('\n')) : []),
      getSourcesArray(tx).length ? `${t('cardSources')}: ${getSourcesArray(tx).join('، ')}` : ''
    ].filter(Boolean).join('\n\n');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        toast(t('cardCopied'));
        return;
      }
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      textarea.remove();
      toast(copied ? t('cardCopied') : t('copyFailed'));
    } catch (error) {
      toast(t('copyFailed'));
    }
  });


  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closePanel('sortPanel');
    }
  });
}

function closePanel(id) { $(id).classList.remove('open'); }
function openPanelEl(id) { $(id).classList.add('open'); }


function initNewPanelEvents() {
  $('btnSort').addEventListener('click', openSort);
  $('sortClose').addEventListener('click', () => closePanel('sortPanel'));
  $('sortPanel').addEventListener('click', e => { if (e.target === $('sortPanel')) closePanel('sortPanel'); });
  document.querySelectorAll('.sort-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      state.sortMode = btn.dataset.sort;
      document.querySelectorAll('.sort-opt').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderTransmitterList();
      closePanel('sortPanel');
      toast(t('sortApplied'));
    });
  });

  $('content').addEventListener('scroll', () => {
    const scrollY = $('content').scrollTop;
    $('btnScrollTop').classList.toggle('visible', scrollY > 300);
    const total = $('content').scrollHeight - $('content').clientHeight;
    const pct = total > 0 ? (scrollY / total * 100).toFixed(1) : 0;
    $('readingProgress').style.width = pct + '%';
  });
  $('btnScrollTop').addEventListener('click', () => {
    $('content').scrollTo({ top: 0, behavior: 'smooth' });
  });
}


function openSort() {
  openPanelEl('sortPanel');
}


function registerRijalServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('service-worker.js').catch((e) => {
    console.warn('Service worker registration failed:', e && e.message ? e.message : e);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', registerRijalServiceWorker, { once: true });
} else {
  registerRijalServiceWorker();
}

window.__rijalTest = {
  state,
  getTx,
  getRow,
  toViewModel,
  normalizeSearchText,
  computeFiltered,
  ensureDeepData,
  deepChunksLeft,
  loadTransmitterIndex,
  loadTransmitterChunk,
  ensureTransmitterLoaded,
  ensureFullTx,
  selectTransmitter,
  toggleFavorite,
  rebuildRows,
  sourcesCount,
  renderTransmitterList,
  updateStats
};

document.addEventListener('DOMContentLoaded', () => {
  document.body.classList.remove('app-intro');
  init().catch(err => {
    console.error('Init failed:', err);
    const loading = document.getElementById('loading');
    if (loading) loading.style.display = 'none';
    document.body.classList.remove('app-intro');
  });
});

document.addEventListener('DOMContentLoaded', () => {
  try {

    const setPointer = (e) => {
      const x = (e.clientX / window.innerWidth) * 100;
      const y = (e.clientY / window.innerHeight) * 100;
      document.body.style.setProperty('--mx', x + '%');
      document.body.style.setProperty('--my', y + '%');
    };
    window.addEventListener('pointermove', setPointer, { passive: true });

    let fx = document.getElementById('fxLayer');
    if (!fx) {
      fx = document.createElement('div');
      fx.id = 'fxLayer';
      document.body.appendChild(fx);
    }
    fx.innerHTML = '';
    const count = window.innerWidth < 768 ? 10 : 22;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      p.className = 'fx-particle';
      const size = 2 + Math.random() * 6;
      p.style.width = size + 'px';
      p.style.height = size + 'px';
      p.style.left = (Math.random() * 100) + 'vw';
      p.style.top = (Math.random() * 100) + 'vh';
      p.style.animationDuration = (10 + Math.random() * 14) + 's';
      p.style.animationDelay = (-Math.random() * 14) + 's';
      p.style.setProperty('--drift', ((Math.random() * 2 - 1) * 120) + 'px');
      p.style.opacity = (0.15 + Math.random() * 0.45).toFixed(2);
      fx.appendChild(p);
    }

    const animateSeq = [
      '.sidebar-top', '.stats-bar', '.transmitter-list', '.detail', '.welcome', '.panel-box'
    ];
    animateSeq.forEach((sel, idx) => {
      document.querySelectorAll(sel).forEach(el => {
        el.style.animationDelay = (idx * 0.05) + 's';
      });
    });

    const header = document.querySelector('.app-header');
    if (header && window.matchMedia('(pointer:fine)').matches) {
      let raf = 0;
      let latestX = 0;
      window.addEventListener('pointermove', (e) => {
        latestX = e.clientX;
        if (raf) return;
        raf = requestAnimationFrame(() => {
          const dx = ((latestX / window.innerWidth) - 0.5) * 8;
          header.style.transform = `translate3d(${dx * 0.08}px,0,0)`;
          raf = 0;
        });
      }, { passive: true });
    }
  } catch (e) {
    console.warn('Animation init failed', e);
  }
});



// Keep the fixed tab bar inside the area the user can actually see. Some mobile
// browsers lay out against a viewport taller than the visible one (toolbars
// overlaying the page); --vv-bottom is that hidden strip at the bottom.
(function trackVisualViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const update = () => {
    const hidden = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--vv-bottom', hidden + 'px');
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  window.addEventListener('orientationchange', update);
  update();
})();
