'use strict';
/* ============================================================
   علم الرجال — واجهة جديدة موصولة ببيانات public/data
   - data/index.json → meta.json → index-N.json (قائمة مضغوطة)
   - search-N.json (فهرس نصي كامل)، N.json (بطاقات كاملة)
   ============================================================ */

const BATCH = 60;                 // عدد البطاقات في كل دفعة عرض
const CONCURRENCY = 3;
const RETRIES = 3;
const FAV_KEY = 'rijal_favorites';
const LAST_KEY = 'rijal_lastId';
const KNOWN_GRADES = { thiqa: 1, hasan: 1, daif: 1, majhul: 1, muwathaq: 1 };

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isTablet = () => window.innerWidth >= 1024;   // وضع الجانبين (قائمة + بطاقة)
const esc = s => s == null ? '' : String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const arr = v => Array.isArray(v) ? v.filter(x => x !== null && x !== undefined && x !== '') : [];
const has = v => v !== null && v !== undefined && v !== '';

/* تطبيع البحث العربي — مطابق لتطبيع الفهرس السابق */
function norm(s) {
  if (!s) return '';
  return String(s).toLowerCase()
    .replace(/[ً-ْٰۖ-ۭ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىی]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/(^|\s)ابن(?=\s|$)/g, '$1بن')
    .replace(/(^|\s)عبد\s+(?=\S)/g, '$1عبد')
    .replace(/[‘’ʻʼʿʾ`']/g, '')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ').trim();
}

/* ============================================================
   الحالة
   ============================================================ */
const S = {
  manifest: null, ver: '', meta: null,
  parts: [], committed: 0, rows: [],
  idxStatus: 'idle', idxPromise: null, idxFailed: 0,
  search: new Map(), searchDone: 0, searchStatus: 'idle', searchPromise: null,
  chunks: new Map(), chunkP: new Map(),
  favs: new Set(), tab: 'search', filter: 'all', query: '', sort: 'default',
  selectedId: null, pushed: false, openToken: 0,
  filtered: [], shown: 0, pending: null, counts: null
};
try {
  const f = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
  if (Array.isArray(f)) S.favs = new Set(f.filter(Number.isInteger));
} catch (e) { /* ignore */ }

/* ============================================================
   جلب البيانات
   ============================================================ */
function dataUrl(key, fallback, id) {
  let rel = (S.manifest && S.manifest[key]) || fallback;
  if (id !== undefined) rel = String(rel).replace(/\{id\}/g, String(id));
  return new URL(rel, new URL('data/index.json', document.baseURI)).href;
}
async function fetchJson(url, useVersion = true) {
  const u = new URL(url, document.baseURI);
  if (useVersion && S.ver && u.origin === location.origin) u.searchParams.set('v', S.ver);
  let last;
  for (let a = 0; a < RETRIES; a++) {
    try {
      const r = await fetch(u.href);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      last = e;
      if (a < RETRIES - 1) await sleep(400 * Math.pow(2, a));
    }
  }
  throw last;
}
async function loadManifest() {
  const m = await fetchJson('data/index.json', false);
  if (!m || !m.dataVersion || !m.transmittersMeta) throw new Error('data/index.json غير صالح');
  S.manifest = m; S.ver = String(m.dataVersion);
  S.meta = await fetchJson(dataUrl('transmittersMeta', 'transmitters/meta.json'));
  if (!S.meta || !Number.isInteger(S.meta.chunks) || !Number.isInteger(S.meta.total)) throw new Error('meta.json غير صالح');
  S.parts = new Array(S.meta.chunks);
}
function normalizeId(id) {
  let n = typeof id === 'number' ? id : parseInt(id, 10);
  const al = S.manifest && S.manifest.transmitterIdAliases;
  if (!Number.isInteger(n) || !al || typeof al !== 'object') return n;
  const seen = new Set();
  while (Object.prototype.hasOwnProperty.call(al, String(n)) && !seen.has(n)) {
    seen.add(n); n = parseInt(al[String(n)], 10);
    if (!Number.isInteger(n)) break;
  }
  return n;
}

/* ---- الفهرس المضغوط ---- */
function commitIndex() {
  let changed = false;
  while (S.committed < S.meta.chunks && Array.isArray(S.parts[S.committed])) {
    for (const e of S.parts[S.committed]) S.rows.push(e);
    S.committed++; changed = true;
  }
  if (changed) S.counts = null;
  return changed;
}
const idxComplete = () => !!S.meta && S.committed >= S.meta.chunks;

let _idxTimer = null;
function scheduleIdxRefresh() {
  if (_idxTimer) return;
  _idxTimer = setTimeout(() => { _idxTimer = null; renderFilters(); refresh(true); }, 200);
}
function ensureIndex() {
  if (idxComplete()) return Promise.resolve();
  if (S.idxPromise) return S.idxPromise;
  S.idxStatus = 'loading'; S.idxFailed = 0;
  const queue = [];
  for (let i = 0; i < S.meta.chunks; i++) if (!Array.isArray(S.parts[i])) queue.push(i);
  const worker = async () => {
    while (queue.length) {
      const i = queue.shift();
      try {
        const part = await fetchJson(dataUrl('transmitterIndexes', 'transmitters/index-{id}.json', i));
        if (!Array.isArray(part)) throw new Error('index chunk ' + i);
        S.parts[i] = part;
        if (commitIndex()) scheduleIdxRefresh();
      } catch (e) { S.idxFailed++; console.warn('index chunk failed', i, e); }
    }
  };
  S.idxPromise = Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker)).then(() => {
    S.idxStatus = idxComplete() ? 'ok' : 'failed';
  }).finally(() => { S.idxPromise = null; scheduleIdxRefresh(); });
  return S.idxPromise;
}

/* ---- فهرس البحث النصي ---- */
function ensureSearch() {
  if (S.searchStatus === 'ok') return Promise.resolve();
  if (S.searchPromise) return S.searchPromise;
  S.searchStatus = 'loading';
  const queue = [];
  for (let i = 0; i < S.meta.chunks; i++) queue.push(i);
  S.searchDone = 0;
  let failed = 0;
  const worker = async () => {
    while (queue.length) {
      const i = queue.shift();
      try {
        const part = await fetchJson(dataUrl('transmitterSearchIndexes', 'transmitters/search-{id}.json', i));
        if (!Array.isArray(part)) throw new Error('search chunk ' + i);
        for (const e of part) if (e && Number.isInteger(e.id) && typeof e.t === 'string') S.search.set(e.id, norm(e.t));
        S.searchDone++;
        updateProgress();
      } catch (e) { failed++; console.warn('search chunk failed', i, e); }
    }
  };
  S.searchPromise = Promise.all(Array.from({ length: CONCURRENCY }, worker)).then(() => {
    S.searchStatus = failed ? 'failed' : 'ok';
  }).finally(() => { S.searchPromise = null; refresh(true); });
  return S.searchPromise;
}

/* ---- البطاقات الكاملة ---- */
function chunkOf(id) {
  const ranges = S.meta && S.meta.ranges;
  if (Array.isArray(ranges)) return ranges.findIndex(r => id >= r.firstId && id <= r.lastId);
  return Math.floor(id / ((S.meta && S.meta.chunkSize) || 250));
}
async function loadChunk(i) {
  if (S.chunks.has(i)) return S.chunks.get(i);
  if (S.chunkP.has(i)) return S.chunkP.get(i);
  const p = (async () => {
    const part = await fetchJson(dataUrl('transmitterChunks', 'transmitters/{id}.json', i));
    if (!Array.isArray(part)) throw new Error('chunk ' + i);
    const m = new Map(); for (const r of part) if (r && Number.isInteger(r.id)) m.set(r.id, r);
    S.chunks.set(i, m); return m;
  })().finally(() => S.chunkP.delete(i));
  S.chunkP.set(i, p); return p;
}
async function loadRecord(id) {
  const i = chunkOf(id);
  if (i < 0) return null;
  return (await loadChunk(i)).get(id) || null;
}

/* ============================================================
   عرض الدرجة (لا تُخترع درجة غير موجودة في البيانات)
   ============================================================ */
function gradeInfo(code, label, style) {
  let c = String(code || '').toLowerCase();
  if (!KNOWN_GRADES[c]) {
    const m = String(style || '').replace(/^status-/, '');
    c = KNOWN_GRADES[m] ? m : 'pending';
  }
  const text = String(label || '').split('—')[0].trim() || 'غير محسوم';
  return { cls: c, text };
}
function gradeBadge(g) { return KNOWN_GRADES[g.cls] ? `<span class="grade ${g.cls}">${esc(g.text)}</span>` : ''; }
const rowGrade = r => gradeInfo('', r.sh, r.ss);
const num = n => Number(n || 0);

/* ============================================================
   التصفية والترتيب
   ============================================================ */
const FILTERS = [
  { k: 'all', label: 'الكل', f: () => true },
  { k: 'evaluations', label: 'لها أقوال', f: r => num(r.ec) > 0 },
  { k: 'kunya', label: 'لها كنية', f: r => num(r.kc) > 0 },
  { k: 'nisba', label: 'لها نسبة', f: r => num(r.nc) > 0 },
  { k: 'laqab', label: 'لها لقب', f: r => num(r.lc) > 0 }
];
function computeCounts() {
  if (S.counts) return S.counts;
  const c = {}; FILTERS.forEach(f => { c[f.k] = 0; });
  for (const r of S.rows) for (const f of FILTERS) if (f.f(r)) c[f.k]++;
  return (S.counts = c);
}
function compute() {
  S.pending = null;
  const q = norm(S.query);
  const needIdx = !!q || S.filter !== 'all' || S.sort !== 'default' || S.tab === 'fav';
  if (needIdx && !idxComplete()) {
    S.pending = S.idxStatus === 'failed' ? { kind: 'indexfail' } : { kind: 'index' };
    if (S.idxStatus !== 'loading' && S.idxStatus !== 'failed') ensureIndex();
    S.filtered = []; return;
  }
  if (q) {
    if (S.searchStatus === 'failed') { S.pending = { kind: 'searchfail' }; S.filtered = []; return; }
    if (S.searchStatus !== 'ok') { S.pending = { kind: 'search' }; ensureSearch(); S.filtered = []; return; }
  }
  const filt = FILTERS.find(f => f.k === S.filter) || FILTERS[0];
  const tokens = q ? q.split(' ').filter(Boolean) : [];
  let out = S.rows.filter(r => {
    if (S.tab === 'fav' && !S.favs.has(r.id)) return false;
    if (!filt.f(r)) return false;
    if (tokens.length) {
      const blob = (S.search.get(r.id) || '') + ' ' + norm(r.n) + ' #' + r.id + ' ' + (r.id + 1);
      for (const t of tokens) if (!blob.includes(t)) return false;
    }
    return true;
  });
  if (tokens.length && S.sort === 'default') {
    const hit = [], rest = [];
    for (const r of out) { const nm = norm(r.n); (tokens.every(t => nm.includes(t)) ? hit : rest).push(r); }
    out = hit.concat(rest);
  }
  if (S.sort === 'name-az') out = [...out].sort((a, b) => (a.n || '').localeCompare(b.n || '', 'ar'));
  else if (S.sort === 'name-za') out = [...out].sort((a, b) => (b.n || '').localeCompare(a.n || '', 'ar'));
  else if (S.sort === 'sources-desc') out = [...out].sort((a, b) => num(b.rc ?? b.sc) - num(a.rc ?? a.sc));
  S.filtered = out;
}

/* ============================================================
   القائمة
   ============================================================ */
let _hl = null, _hlQ = null;
function hlRegex() {
  if (_hlQ === S.query) return _hl;
  _hlQ = S.query;
  const raw = S.query.trim();
  if (!raw) return (_hl = null);
  const toks = raw.split(/\s+/).filter(Boolean).map(t => t
    .replace(/[ً-ْٰـ]/g, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[اأإآٱ]/g, '[اأإآٱ]').replace(/[هة]/g, '[هة]').replace(/[يىی]/g, '[يىی]'));
  try { _hl = new RegExp('(' + toks.join('|') + ')', 'gi'); } catch (e) { _hl = null; }
  return _hl;
}
function hl(text) {
  const t = String(text || ''); const re = hlRegex();
  if (!re) return esc(t);
  let out = '', last = 0, m; re.lastIndex = 0;
  while ((m = re.exec(t))) {
    if (!m[0].length) { re.lastIndex++; continue; }
    out += esc(t.slice(last, m.index)) + '<mark>' + esc(m[0]) + '</mark>';
    last = m.index + m[0].length;
  }
  return out + esc(t.slice(last));
}
function cardHtml(r) {
  const fav = S.favs.has(r.id);
  const src = num(r.rc ?? r.sc), ev = num(r.ec);
  const parts = [`<span class="num">#${r.id + 1}</span>`];
  if (src) parts.push(`<span>مصادر <span class="num">${src}</span></span>`);
  if (ev) parts.push(`<span>أقوال <span class="num">${ev}</span></span>`);
  const sub = parts.map((p, i) => (i ? '<span class="sep">·</span>' : '') + p).join('');
  return `<article class="card${S.selectedId === r.id ? ' open' : ''}" data-id="${r.id}" role="button" tabindex="0">
    <div class="name">${hl(r.n)}</div>
    <div class="meta">${fav ? '<span class="mark-fav" title="محفوظ">★</span>' : ''}${gradeBadge(rowGrade(r))}</div>
    <div class="sub">${sub}</div>
  </article>`;
}
function pendingHtml(p) {
  const total = S.meta.chunks;
  if (p.kind === 'index') return `<div class="list-note">جارٍ تحميل فهرس القائمة لإكمال النتائج…<br><progress id="prog" max="${total}" value="${S.committed}"></progress></div>`;
  if (p.kind === 'search') return `<div class="list-note">جارٍ تحميل فهرس البحث الكامل (مرة واحدة)…<br><progress id="prog" max="${total}" value="${S.searchDone}"></progress></div>`;
  const what = p.kind === 'searchfail' ? 'فهرس البحث الكامل' : 'فهرس القائمة';
  return `<div class="list-note">تعذّر تحميل ${what}؛ لم تُعرض نتائج جزئية حتى لا تُعدّ كاملة.<br><button type="button" data-retry="${p.kind}">إعادة المحاولة</button></div>`;
}
function updateProgress() {
  const p = $('#prog'); if (!p) return;
  p.value = S.pending && S.pending.kind === 'index' ? S.committed : S.searchDone;
}
function updateMeta() {
  const listTab = S.tab === 'search' || S.tab === 'grades' || S.tab === 'fav';
  $('#res-count').textContent = listTab ? (S.pending ? '…' : S.filtered.length) : '—';
  $('#total-count').textContent = S.meta ? S.meta.total : 0;
  $('#fav-count').textContent = S.favs.size;
  const st = $('#statusline');
  if (S.meta && !idxComplete() && S.idxStatus !== 'failed') {
    st.textContent = `جارٍ تحميل الفهرس ${S.committed}/${S.meta.chunks}…`; st.classList.add('show');
  } else { st.classList.remove('show'); st.textContent = ''; }
}
function renderList(keep) {
  if (S.tab === 'sources') return;
  compute(); updateMeta();
  const el = $('#list');
  if (S.pending) { el.innerHTML = pendingHtml(S.pending); S.shown = 0; return; }
  if (!S.filtered.length) {
    const fav = S.tab === 'fav';
    el.innerHTML = `<div class="empty"><div class="orn">${fav ? '☆' : '❖'}</div><h3>${fav ? 'لا محفوظات بعد' : 'لا نتائج مطابقة'}</h3><p>${fav ? 'افتح أي بطاقة واضغط زر الحفظ لإضافتها هنا.' : 'جرّب صياغة أخرى للاسم، أو أزل بعض الفلاتر.'}</p></div>`;
    S.shown = 0; return;
  }
  S.shown = Math.min(S.filtered.length, keep ? Math.max(S.shown, BATCH) : BATCH);
  el.innerHTML = S.filtered.slice(0, S.shown).map(cardHtml).join('') + endHtml();
}
const endHtml = () => S.shown < S.filtered.length ? `<div class="list-end">${S.shown} / ${S.filtered.length}</div>` : '';
function appendBatch() {
  if (S.pending || S.shown >= S.filtered.length || !(S.tab === 'search' || S.tab === 'grades' || S.tab === 'fav')) return;
  const el = $('#list'); const end = el.querySelector('.list-end'); if (end) end.remove();
  const next = Math.min(S.filtered.length, S.shown + BATCH);
  el.insertAdjacentHTML('beforeend', S.filtered.slice(S.shown, next).map(cardHtml).join(''));
  S.shown = next; el.insertAdjacentHTML('beforeend', endHtml());
}
function refresh(keep) { if (S.tab === 'sources') { updateMeta(); return; } renderList(keep); }
function markActive() {
  $$('#list .card').forEach(c => c.classList.toggle('open', Number(c.dataset.id) === S.selectedId));
}

/* ============================================================
   الفلاتر والتبويبات
   ============================================================ */
function renderFilters() {
  const box = $('#filters');
  const c = idxComplete() || S.rows.length ? computeCounts() : null;
  box.innerHTML = FILTERS.map(f => `<button type="button" class="chip${S.filter === f.k ? ' on' : ''}" data-f="${f.k}" aria-pressed="${S.filter === f.k}">${f.label}${c ? `<span class="count">${c[f.k]}${idxComplete() ? '' : '+'}</span>` : ''}</button>`).join('');
}
function switchTab(tab) {
  S.tab = tab;
  $$('.tab').forEach(t => { const on = t.dataset.tab === tab; t.classList.toggle('on', on); t.setAttribute('aria-selected', on); });
  $('#filters').hidden = !(tab === 'search' || tab === 'grades');
  if (tab === 'search') S.filter = 'all';
  else if (tab === 'grades') S.filter = 'evaluations';
  else S.filter = 'all';
  $('#main').scrollTop = 0;
  if (tab === 'sources') { renderAbout(); updateMeta(); return; }
  renderFilters(); renderList(false);
}
function renderAbout() {
  const m = S.meta || {};
  const stat = (n, l) => `<div class="stat"><b>${esc(n)}</b><span>${l}</span></div>`;
  $('#list').innerHTML = `<div class="about">
    <div class="about-intro">
      <span class="about-kicker">موسوعة علم الرجال</span>
      <h2>محتويات القاعدة</h2>
      <p>فهرس للتراجم ومواضع النصوص الأصلية والشواهد التقييمية في المصادر الرجالية.</p>
    </div>
    <div class="stat-grid">
      ${stat(m.total ?? '—', 'ترجمة')}
      ${stat(m.sourceRecordCount ?? '—', 'موضع في المصادر')}
      ${stat(m.evaluationCount ?? '—', 'شاهد تقييمي')}
    </div>
    <h3 class="about-section-title">منهج عرض البيانات</h3>
    <p>تُعرض النصوص المنقولة مع إحالاتها المتاحة، ولا يُحوَّل وجود الاسم في مصدر أو ورود لفظ في سياق منقول إلى حكم نهائي على الراوي تلقائياً.</p>
    <p>تشابه الأسماء وحده لا يثبت اتحاد أصحابها؛ لذلك ينبغي مراجعة النص الأصلي وسياقه ونسبة القول قبل الاستدلال به.</p>
  </div>`;
}

/* ============================================================
   لوحة التفاصيل
   ============================================================ */
const dl = pairs => {
  const rows = pairs.filter(([, v]) => has(v) && !(Array.isArray(v) && !v.length));
  if (!rows.length) return '';
  return `<dl class="dgrid">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${Array.isArray(v) ? v.map(esc).join('، ') : esc(v)}</dd>`).join('')}</dl>`;
};
const section = (title, html, count) => html ? `<div class="section"><h3>${title}${count ? ` <span class="section-count">${count}</span>` : ''}</h3>${html}</div>` : '';

function refParts(ev, rec) {
  const p = [];
  if (has(ev.sourceBook)) p.push(ev.sourceBook);
  if (has(ev.volume)) p.push('المجلد ' + ev.volume);
  if (has(ev.page)) p.push('ص ' + ev.page);
  if (has(ev.entryNumber)) p.push('رقم الترجمة ' + ev.entryNumber);
  return p.join(' · ');
}
function evalHtml(ev, rec) {
  const text = ev.originalText || ev.quotedText || '';
  const head = [ev.assessmentType, ev.evaluationTerm].filter(has);
  const sr = arr(rec.sourceRecords).find(r => r.recordId === ev.recordId);
  const flags = [];
  if (ev.attributionStatus) flags.push(`<span class="flag">نسبة القول: ${esc(ev.attributionStatus)}</span>`);
  if (ev.evaluatedObject && ev.evaluatedObject !== 'الراوي') flags.push(`<span class="flag warn">الموضوع: ${esc(ev.evaluatedObject)}</span>`);
  const detail = dl([
    ['موضوع الشاهد', ev.evaluatedObject], ['مؤلف المصدر', ev.sourceAuthor || ev.reportedFromAuthor],
    ['مستوى المصدر', ev.sourceLevel], ['منقول عن', ev.reportedFromBook], ['طريق النقل', ev.reportedVia],
    ['علامة المصدر', ev.sourceMarker], ['الفصل', sr && sr.chapter], ['عنوان القسم', sr && sr.sectionHeading],
    ['السياق', ev.context && ev.context !== text ? ev.context : ''], ['ملاحظة', ev.note]
  ]);
  return `<div class="quote">
    ${head.length ? `<div class="term">${head.map(esc).join(' — ')}</div>` : ''}
    ${text ? `<div class="text original">«${hl(text)}»</div>` : ''}
    <div class="attr">
      ${ev.critic ? `<span class="scholar">${esc(ev.critic)}</span>` : ''}
      <span class="cite">${esc(refParts(ev, rec))}</span>
      ${flags.join('')}
    </div>
    ${detail ? `<details><summary>تفاصيل الشاهد</summary>${detail}</details>` : ''}
  </div>`;
}
function relPills(list) {
  const items = arr(list);
  if (!items.length) return '<span class="muted small">لا توجد بيانات مسجّلة.</span>';
  return items.map(x => {
    const name = typeof x === 'string' ? x : (x && x.name);
    if (!name) return '';
    return `<button type="button" class="pill link" data-q="${esc(name)}" title="ابحث عن هذا الاسم">${esc(name)}</button>`;
  }).join('');
}
function panelTitle(rec) {
  const sub = [arr(rec.kunya)[0], arr(rec.nisba).join(' '), arr(rec.laqab)[0]].filter(has).join(' · ');
  return `<h2>${esc(rec.name)}</h2><div class="sub">${esc(sub) || ('#' + (rec.id + 1))}</div>`;
}
function renderRecord(rec) {
  const g = gradeInfo(rec.gradeCode, rec.gradeLabel, rec.shiaStatusStyle);
  const fav = S.favs.has(rec.id);
  $('#panel-title').innerHTML = panelTitle(rec);
  const fb = $('#panel-fav');
  fb.classList.toggle('on', fav); fb.setAttribute('aria-pressed', fav);
  fb.querySelector('svg').setAttribute('fill', fav ? 'currentColor' : 'none');

  const hasFinalGrade = KNOWN_GRADES[g.cls];
  const evs = arr(rec.evaluations);
  const srcRecs = arr(rec.sourceRecords);
  const tnotes = arr(rec.translationNotes);

  $('#panel-body').innerHTML = `
    <div class="panel-chips">
      ${hasFinalGrade ? gradeBadge(g) : ''}
      ${rec.contradictionsPresent ? '<span class="contradiction-badge">⚠ تعارض</span>' : ''}
      <div class="chip-actions">
        <button class="icon-btn" type="button" data-act="copy" aria-label="نسخ البطاقة" title="نسخ البطاقة"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg></button>
        <button class="icon-btn" type="button" data-act="share" aria-label="مشاركة" title="مشاركة"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg></button>
      </div>
    </div>
    ${hasFinalGrade && rec.gradeReason ? `<div class="section"><h3>الحكم الرجالي</h3><div class="note-box"><b>${esc(rec.gradeLabel)}</b> — ${esc(rec.gradeReason)}</div></div>` : ''}
    ${section('النص الأصلي', rec.originalBio ? `<div class="quote"><div class="text original">${hl(rec.originalBio)}</div></div>` : '')}
    ${section('البيانات الأساسية', dl([
      ['رقم السجل', String(rec.id + 1)], ['الكنية', arr(rec.kunya)], ['النسبة', arr(rec.nisba)], ['اللقب', arr(rec.laqab)],
      ['الأسماء المرتبطة', arr(rec.identifiers)], ['المصدر', rec.sourceBook], ['الإحالة', rec.sourceRef],
      ['المذهب', arr(rec.madhhabInformation)], ['الصفة', arr(rec.personRoles)]
    ]))}
    ${section('شواهد الأقوال والتقييمات', evs.map(e => evalHtml(e, rec)).join(''), evs.length)}
    ${section('مواضع المصادر الأصلية', srcRecs.map(r => `<div class="record"><h4>${esc(r.sourceTitle || 'مصدر')}</h4>${dl([
      ['الإحالة', r.reference], ['الجزء', r.part], ['المجلد', r.volume],
      ['من الصفحة', r.pageStart], ['إلى الصفحة', r.pageEnd !== r.pageStart ? r.pageEnd : ''], ['رقم الترجمة', r.entryNumber],
      ['الفصل', r.chapter], ['القسم', r.sectionHeading], ['علامات المصدر', arr(r.sourceMarkers)]
    ])}</div>`).join(''), srcRecs.length)}
    ${section('الشيوخ المحتملون', `<div class="pills">${relPills(rec.teachers)}</div>`)}
    ${section('التلاميذ المحتملون', `<div class="pills">${relPills(rec.students)}</div>`)}
    ${section('ملاحظات الترجمة', tnotes.length ? `<div class="note-box">${tnotes.map(n => `<p class="pre">${esc(n)}</p>`).join('')}</div>` : '')}
    ${section('المصادر', arr(rec.sources).length ? `<div class="pills">${arr(rec.sources).map(s => `<span class="pill static">${esc(s)}</span>`).join('')}</div>` : '', arr(rec.sources).length)}`;
  $('#panel-body').dataset.id = rec.id;
}
function skeleton() {
  $('#panel-body').innerHTML = `<div class="skel-block" aria-busy="true"><span class="skel" style="width:60%"></span><span class="skel" style="width:90%"></span><span class="skel" style="width:75%"></span><span class="skel" style="width:85%"></span></div>`;
}
function welcome() {
  $('#panel-title').innerHTML = '';
  $('#panel-body').innerHTML = `<div class="welcome"><div class="orn">❖</div><h3>اختر راوياً من القائمة</h3><p>تظهر هنا بطاقة الراوي بنصوصها الأصلية وشواهدها ومواضع مصادرها.</p></div>`;
}

async function showRecord(rawId) {
  const id = normalizeId(rawId);
  const panel = $('#panel');
  if (!Number.isInteger(id) || id < 0 || (S.meta && id >= S.meta.total)) { hideRecord(); toast('الترجمة غير موجودة'); return; }
  const token = ++S.openToken;
  S.selectedId = id; markActive();
  panel.classList.remove('is-empty'); panel.setAttribute('aria-hidden', 'false');
  const row = S.rows.find(r => r.id === id);
  $('#panel-title').innerHTML = `<h2>${esc(row ? row.n : '…')}</h2><div class="sub">#${id + 1}</div>`;
  skeleton();
  if (!isTablet()) requestAnimationFrame(() => panel.classList.add('open'));
  $('#panel-body').scrollTop = 0;
  try {
    const rec = await loadRecord(id);
    if (token !== S.openToken) return;
    if (!rec) { toast('الترجمة غير موجودة'); hideRecord(); return; }
    renderRecord(rec);
    try { localStorage.setItem(LAST_KEY, String(id)); } catch (e) { /* ignore */ }
  } catch (e) {
    if (token !== S.openToken) return;
    $('#panel-body').innerHTML = `<div class="list-note">تعذّر تحميل البطاقة.<br><button type="button" data-reopen="${id}">إعادة المحاولة</button></div>`;
  }
}
function hideRecord() {
  S.openToken++; S.selectedId = null; markActive();
  const panel = $('#panel');
  panel.classList.remove('open'); panel.setAttribute('aria-hidden', 'true');
  if (isTablet()) { panel.classList.add('is-empty'); welcome(); }
}
function openRecord(id) {
  const h = '#/r/' + id;
  if (isTablet()) { history.replaceState(null, '', h); showRecord(id); return; }
  if (location.hash === h) { showRecord(id); return; }
  S.pushed = true; location.hash = h;
}
function closePanel() {
  if (/^#\/r\/\d+$/.test(location.hash)) {
    if (S.pushed) { S.pushed = false; history.back(); return; }
    history.replaceState(null, '', location.pathname + location.search);
  }
  hideRecord();
}
function route() {
  const m = location.hash.match(/^#\/r\/(\d+)$/);
  if (m) showRecord(+m[1]); else hideRecord();
}

/* ============================================================
   الحفظ / النسخ / المشاركة
   ============================================================ */
function saveFavs() { try { localStorage.setItem(FAV_KEY, JSON.stringify([...S.favs])); } catch (e) { /* ignore */ } }
function toggleFav() {
  const id = S.selectedId; if (id === null) return;
  if (S.favs.has(id)) S.favs.delete(id); else S.favs.add(id);
  saveFavs();
  const fav = S.favs.has(id), fb = $('#panel-fav');
  fb.classList.toggle('on', fav); fb.setAttribute('aria-pressed', fav);
  fb.querySelector('svg').setAttribute('fill', fav ? 'currentColor' : 'none');
  refresh(true); markActive();
}
async function copyCard() {
  const id = S.selectedId; const rec = id !== null && S.chunks.get(chunkOf(id)) && S.chunks.get(chunkOf(id)).get(id);
  if (!rec) return;
  const text = [
    rec.name, `السجل: #${rec.id + 1}`, rec.originalBio || '',
    ...arr(rec.evaluations).map(e => [e.evaluationTerm, e.originalText || e.quotedText, e.critic && `— ${e.critic}`, refParts(e, rec)].filter(has).join('\n')),
    arr(rec.sources).length ? 'المصادر: ' + arr(rec.sources).join('، ') : ''
  ].filter(has).join('\n\n');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
    else {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand && document.execCommand('copy'); ta.remove(); if (!ok) throw new Error('copy');
    }
    toast('تم نسخ البطاقة');
  } catch (e) { toast('تعذّر النسخ'); }
}
async function shareCard() {
  const id = S.selectedId; if (id === null) return;
  const url = `${location.origin}${location.pathname}#/r/${id}`;
  const row = S.rows.find(r => r.id === id);
  if (navigator.share) { try { await navigator.share({ title: row ? row.n : 'علم الرجال', url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('تم نسخ الرابط'); } catch (e) { toast('تعذّرت المشاركة'); }
}
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ============================================================
   الأحداث
   ============================================================ */
function setQuery(q, focus) {
  const input = $('#q');
  input.value = q; S.query = q;
  $('#search-clear').classList.toggle('visible', !!q);
  if (S.tab === 'fav' || S.tab === 'sources') switchTab('search'); else renderList(false);
  $('#main').scrollTop = 0;
  if (focus) input.focus();
}
function bindEvents() {
  const input = $('#q');
  let t = null;
  input.addEventListener('input', e => {
    S.query = e.target.value;
    $('#search-clear').classList.toggle('visible', !!S.query);
    clearTimeout(t);
    t = setTimeout(() => {
      if (S.tab === 'sources') switchTab('search'); else renderList(false);
      $('#main').scrollTop = 0;
    }, 140);
  });
  $('#search-clear').addEventListener('click', e => { e.stopPropagation(); setQuery('', true); });
  $('#searchbox').addEventListener('click', e => { if (!e.target.closest('.clear-btn')) input.focus(); });

  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    S.filter = b.dataset.f; renderFilters(); renderList(false); $('#main').scrollTop = 0;
  });
  $('#list').addEventListener('click', e => {
    const retry = e.target.closest('[data-retry]');
    if (retry) {
      if (retry.dataset.retry === 'searchfail') { S.searchStatus = 'idle'; S.search.clear(); } else { S.idxStatus = 'idle'; }
      renderList(false); return;
    }
    const card = e.target.closest('.card'); if (card) openRecord(Number(card.dataset.id));
  });
  $('#list').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.card'); if (!card) return;
    e.preventDefault(); openRecord(Number(card.dataset.id));
  });
  $('#main').addEventListener('scroll', () => {
    const m = $('#main');
    if (m.scrollTop + m.clientHeight > m.scrollHeight - 700) appendBatch();
  }, { passive: true });

  $('#panel-body').addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (act) { if (act.dataset.act === 'copy') copyCard(); else shareCard(); return; }
    const q = e.target.closest('[data-q]');
    if (q) { const name = q.dataset.q; if (!isTablet()) closePanel(); setQuery(name, false); return; }
    const re = e.target.closest('[data-reopen]'); if (re) showRecord(Number(re.dataset.reopen));
  });
  $('#panel-fav').addEventListener('click', toggleFav);
  $('#close-panel').addEventListener('click', closePanel);
  $$('.tab').forEach(b => b.addEventListener('click', () => {
    if (!isTablet() && S.selectedId !== null) closePanel();
    switchTab(b.dataset.tab);
  }));

  const sortBtn = $('#btn-sort'), menu = $('#sortmenu');
  const setMenu = open => { menu.classList.toggle('open', open); sortBtn.setAttribute('aria-expanded', open); };
  sortBtn.addEventListener('click', e => { e.stopPropagation(); setMenu(!menu.classList.contains('open')); });
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-sort]'); if (!b) return;
    S.sort = b.dataset.sort;
    $$('#sortmenu button').forEach(x => x.classList.toggle('on', x === b));
    setMenu(false); if (S.tab === 'search' || S.tab === 'grades' || S.tab === 'fav') { renderList(false); $('#main').scrollTop = 0; }
  });
  document.addEventListener('click', e => { if (!e.target.closest('.top-actions')) setMenu(false); });

  document.addEventListener('keydown', e => {
    const tag = document.activeElement && document.activeElement.tagName;
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA';
    if ((e.key === '/' && !inInput) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); input.focus(); input.select(); }
    else if (e.key === 'Escape') {
      if (menu.classList.contains('open')) setMenu(false);
      else if (inInput) input.blur();
      else if (S.selectedId !== null && !isTablet()) closePanel();
    }
  });
  window.addEventListener('hashchange', route);
  let lastTablet = isTablet();
  window.addEventListener('resize', () => {
    const now = isTablet(); if (now === lastTablet) return; lastTablet = now;
    const panel = $('#panel');
    if (now) { panel.classList.remove('open'); if (S.selectedId === null) { panel.classList.add('is-empty'); welcome(); } }
    else if (S.selectedId !== null) panel.classList.add('open');
  });
}

/* ============================================================
   التهيئة
   ============================================================ */
async function init() {
  bindEvents();
  updateMeta();
  $('#list').innerHTML = '<div class="list-note">جارٍ تحميل قاعدة بيانات الرجال…</div>';
  try {
    await loadManifest();
    const first = await fetchJson(dataUrl('transmitterIndexes', 'transmitters/index-{id}.json', 0));
    if (!Array.isArray(first)) throw new Error('index-0');
    S.parts[0] = first; commitIndex();
  } catch (e) {
    console.error('تعذّر تحميل البيانات', e);
    $('#list').innerHTML = '<div class="list-note">تعذّر تحميل قاعدة البيانات.<br><button type="button" id="reload">إعادة المحاولة</button></div>';
    $('#reload').addEventListener('click', () => location.reload());
    return;
  }
  renderFilters(); renderList(false);
  ensureIndex();                     // إكمال الفهرس في الخلفية
  const m = location.hash.match(/^#\/r\/(\d+)$/);
  if (m) showRecord(+m[1]);
  else if (isTablet()) {
    $('#panel').classList.add('is-empty'); welcome();
    let last = NaN; try { last = parseInt(localStorage.getItem(LAST_KEY), 10); } catch (e) { /* ignore */ }
    if (Number.isInteger(last) && last >= 0 && last < S.meta.total) openRecord(last);
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
