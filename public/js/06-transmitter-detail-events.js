function selectTransmitter(id) {
  const normalized = normalizeId(id);
  if (!Number.isInteger(normalized) || normalized < 0) return;
  id = normalized;
  state.activeId = id;

  const list = $('txList');
  if (list) list.querySelectorAll('.tx-item').forEach(el => {
    const selected = Number(el.dataset.id) === id;
    el.classList.toggle('active', selected);
    el.setAttribute('aria-selected', selected ? 'true' : 'false');
  });

  // Switch the mobile pane before rendering so the biography is visible as soon
  // as its data request begins. Desktop keeps the two-column layout.
  if (window.innerWidth <= 768) setActiveTab('detail');
  else state.activeTab = 'detail';

  renderDetail(id);
  saveSettings();
}

(function cleanupObsoleteKeys() {
  var OBSOLETE_KEYS = ['rijal_ai_chat_v1', 'rijal_trans_cache_v3'];
  try {
    OBSOLETE_KEYS.forEach(function (key) {
      if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    });
  } catch (e) {}
})();

function showSkeleton() {
  const skEl = (width) => {
    const span = document.createElement('span');
    span.setAttribute('aria-hidden', 'true');
    span.style.cssText = `display:inline-block;background:var(--ink-3);border-radius:4px;height:1em;width:${width}px;animation:skPulse 1.2s ease-in-out infinite;`;
    return span;
  };
  if (!document.getElementById('skStyle')) {
    const style = document.createElement('style');
    style.id = 'skStyle';
    style.textContent = '@keyframes skPulse{0%,100%{opacity:.4}50%{opacity:.9}}';
    document.head.appendChild(style);
  }
  for (const [id, widths] of [['detBio', [200,160,180]], ['detAnalysis', [240,200,220,180,200]], ['scShiaText', [120]]]) {
    const target = $(id);
    target.replaceChildren(...widths.flatMap((width, index) => index ? [document.createTextNode(' '), skEl(width)] : [skEl(width)]));
  }
  const sourceList = $('detSources');
  sourceList.replaceChildren();
  [160,140].forEach(width => {
    const li = document.createElement('li');
    li.className = 'src-item';
    li.appendChild(skEl(width));
    sourceList.appendChild(li);
  });
}

function fillDetail(tx) {
  if (tx._light) return;
  $('scShiaDot').className = 'sc-dot dot-unknown';
  $('scShiaVal').className = 'sc-value unknown';

  const shiaStatus = t('unknownStatus');
  const bio = tx.bio || '';
  const analysis = tx.analysis || '';
  const sources = getSourcesArray(tx);

  $('scShiaText').textContent = shiaStatus;

  const bioEl = $('detBio');
  bioEl.textContent = bio;

  const ids=Array.isArray(tx.identifiers)?tx.identifiers:[];
  const idsSection=$('identifiersSection'), idsList=$('detIdentifiers');
  if(idsSection && idsList){
    idsList.innerHTML='';
    ids.forEach(value=>{const li=document.createElement('li');li.className='src-item';li.textContent=value;idsList.appendChild(li);});
    idsSection.style.display=ids.length?'':'none';
  }

  const metadataSection=$('metadataSection'), metadataList=$('detMetadata');
  if(metadataSection && metadataList){
    metadataList.innerHTML='';
    const metadataItems=[];
    const addMeta=(label,value)=>{
      const values=Array.isArray(value)?value.filter(Boolean):((typeof value==='string' && value.trim())?[value.trim()]:[]);
      if(values.length) metadataItems.push(`${label}: ${values.join('، ')}`);
    };
    addMeta(t('metadataMadhhab'),tx.madhhabInformation);
    addMeta(t('metadataRoles'),tx.personRoles);
    addMeta(t('metadataIdentity'),tx.identityReviewNote);
    if(tx.nameReviewNote && tx.nameReviewNote!==tx.identityReviewNote) addMeta(t('metadataName'),tx.nameReviewNote);
    addMeta(t('metadataNotes'),tx.translationNotes);
    metadataItems.forEach(value=>{const li=document.createElement('li');li.className='src-item';li.textContent=value;metadataList.appendChild(li);});
    metadataSection.style.display=metadataItems.length?'':'none';
  }

  const relationshipSection=$('relationshipsSection');
  const relationRows=(id,rows)=>{
    const list=$(id); if(!list)return;
    list.innerHTML='';
    (Array.isArray(rows)?rows:[]).forEach(item=>{
      const li=document.createElement('li'); li.className='src-item';
      li.textContent=(item.name||'اسم غير متاح')+' — صلة محتملة غير محققة'; list.appendChild(li);
    });
    if(!rows || !rows.length){const li=document.createElement('li');li.className='src-item';li.textContent='لا توجد صلات مسجلة';list.appendChild(li);}
  };
  relationRows('detTeachers',tx.teachers); relationRows('detStudents',tx.students);
  if(relationshipSection) relationshipSection.style.display=((tx.teachers||[]).length||(tx.students||[]).length)?'':'none';


  const ob = typeof tx.originalBio === 'string' ? tx.originalBio : '';
  const obSection = $('originalBioSection');
  const obEl = $('detOriginalBio');
  if (obSection && obEl) {
    if (ob) {
      obEl.textContent = ob;
      obSection.style.display = '';
    } else {
      obSection.style.display = 'none';
    }
  }

  if (analysis && analysis.trim()) {
    $('detAnalysis').textContent = String(analysis);
    $('analysisSection').style.display = '';
  } else {
    $('analysisSection').style.display = 'none';
  }

  const evalSection = $('evaluationSection');
  const evalWrap = $('detEvaluations');
  const evaluations = Array.isArray(tx.evaluations) ? tx.evaluations : [];
  if (evalSection && evalWrap) {
    evalWrap.replaceChildren();
    evaluations.forEach(ev => {
      const card = document.createElement('article');
      card.className = 'evaluation-card';
      card.dir = 'rtl';
      const appendLine = (label, value, className = 'evaluation-meta') => {
        if (value === null || value === undefined || value === '') return;
        const line = document.createElement('div');
        line.className = className;
        line.textContent = `${label}: ${value}`;
        card.appendChild(line);
      };
      const heading = document.createElement('div');
      heading.className = 'evaluation-heading';
      heading.textContent = [ev.assessmentType, ev.evaluationTerm].filter(Boolean).join(' — ') || 'شاهد غير مصنف';
      card.appendChild(heading);
      appendLine('موضوع الشاهد', ev.evaluatedObject);
      appendLine('الناقد', ev.critic);
      appendLine('المصدر', ev.sourceBook);
      appendLine('مؤلف المصدر', ev.sourceAuthor || ev.reportedFromAuthor);
      appendLine('مستوى المصدر', ev.sourceLevel);
      appendLine('نسبة القول', ev.attributionStatus);
      appendLine('منقول عن', ev.reportedFromBook);
      appendLine('طريق النقل', ev.reportedVia);
      const quotedText = ev.originalText || ev.quotedText;
      if (quotedText) {
        const quote = document.createElement('blockquote');
        quote.className = 'evaluation-quote';
        quote.textContent = quotedText;
        card.appendChild(quote);
      }
      if (ev.context && ev.context !== quotedText) appendLine('السياق', ev.context, 'evaluation-context');
      const sourceRecord = (Array.isArray(tx.sourceRecords) ? tx.sourceRecords : []).find(record => record.recordId === ev.recordId);
      if (sourceRecord) {
        appendLine('عنوان السجل الأصلي', sourceRecord.sourceTitle);
        appendLine('نوع السجل', sourceRecord.recordType);
        appendLine('الفصل', sourceRecord.chapter);
        appendLine('عنوان القسم', sourceRecord.sectionHeading);
        appendLine('علامات المصدر', Array.isArray(sourceRecord.sourceMarkers) ? sourceRecord.sourceMarkers.filter(Boolean).join('، ') : '');
      }
      const referenceParts = [];
      if (ev.volume !== null && ev.volume !== undefined) referenceParts.push(`المجلد ${ev.volume}`);
      if (ev.page !== null && ev.page !== undefined) referenceParts.push(`الصفحة ${ev.page}`);
      if (ev.entryNumber !== null && ev.entryNumber !== undefined) referenceParts.push(`رقم الترجمة ${ev.entryNumber}`);
      if (sourceRecord) {
        if (sourceRecord.sourceTitle && !ev.sourceBook) referenceParts.push(sourceRecord.sourceTitle);
        if (sourceRecord.reference) referenceParts.push(sourceRecord.reference);
        if (sourceRecord.part !== null && sourceRecord.part !== undefined) referenceParts.push(`الجزء ${sourceRecord.part}`);
        if (sourceRecord.pageStart !== null && sourceRecord.pageStart !== undefined) referenceParts.push(`بداية الصفحة ${sourceRecord.pageStart}`);
        if (sourceRecord.pageEnd !== null && sourceRecord.pageEnd !== undefined && sourceRecord.pageEnd !== sourceRecord.pageStart) referenceParts.push(`نهاية الصفحة ${sourceRecord.pageEnd}`);
        if (sourceRecord.entryNumber !== null && sourceRecord.entryNumber !== undefined && ev.entryNumber === null) referenceParts.push(`رقم الترجمة ${sourceRecord.entryNumber}`);
      }
      if (ev.sourceMarker) referenceParts.push(`علامة المصدر ${ev.sourceMarker}`);
      if (referenceParts.length) appendLine('الإحالة', referenceParts.join('، '), 'evaluation-reference');
      appendLine('ملاحظة منهجية', ev.note);
      if (ev.manualReviewRequired) appendLine('حالة التحقق', 'يتطلب هذا الشاهد مراجعة بشرية ولا يمثل حكماً نهائياً.', 'evaluation-warning');
      evalWrap.appendChild(card);
    });
    evalSection.style.display = evaluations.length ? '' : 'none';
  }

  // Display each existing source occurrence as its own citation card.
  // These are source records already present in the database, not inferred citations.
  const sourceRecords = Array.isArray(tx.sourceRecords) ? tx.sourceRecords : [];
  const sourceRecordsSection = $('sourceRecordsSection');
  const sourceRecordsWrap = $('detSourceRecords');
  if (sourceRecordsSection && sourceRecordsWrap) {
    sourceRecordsWrap.replaceChildren();
    sourceRecords.forEach(record => {
      const card = document.createElement('article');
      card.className = 'source-record-card';
      const heading = document.createElement('h4');
      heading.textContent = record.sourceTitle || 'مصدر غير مسمى';
      card.appendChild(heading);
      const fields = [
        ['نوع السجل', record.recordType], ['الفصل', record.chapter],
        ['عنوان القسم', record.sectionHeading], ['الإحالة', record.reference],
        ['الجزء', record.part], ['المجلد', record.volume],
        ['من الصفحة', record.pageStart], ['إلى الصفحة', record.pageEnd],
        ['رقم الترجمة في المصدر', record.entryNumber],
        ['علامات المصدر', Array.isArray(record.sourceMarkers) ? record.sourceMarkers.filter(Boolean).join('، ') : '']
      ];
      fields.forEach(([label, value]) => {
        if (value === null || value === undefined || value === '') return;
        const line = document.createElement('p');
        const strong = document.createElement('strong');
        strong.textContent = `${label}: `;
        const span = document.createElement('span');
        span.textContent = String(value);
        line.append(strong, span);
        card.appendChild(line);
      });
      if (record.manualReviewRequired) {
        const warning = document.createElement('p');
        warning.className = 'source-record-warning';
        warning.textContent = 'بيانات الإحالة تحتاج إلى مراجعة بشرية.';
        card.appendChild(warning);
      }
      sourceRecordsWrap.appendChild(card);
    });
    sourceRecordsSection.style.display = sourceRecords.length ? '' : 'none';
  }

  const sourceList = $('detSources');
  sourceList.innerHTML = '';
  if (sources.length) {
    sources.forEach(s => {
      const li = document.createElement('li');
      li.className = 'src-item';
      li.textContent = s;
      sourceList.appendChild(li);
    });
  } else {
    const li = document.createElement('li');
    li.className = 'src-item';
    li.textContent = t('noSources');
    sourceList.appendChild(li);
  }
}

function showDetailLoadError() {
  const target = $('detBio');
  target.replaceChildren();
  const message = document.createElement('p');
  message.textContent = t('chunkLoadFailed');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t('retryLabel');
  button.addEventListener('click', () => {
    if (state.activeId === null) return;
    const chunk = transmitterChunkForId(state.activeId);
    if (chunk >= 0) state.chunkStatus[chunk] = 'pending';
    renderDetail(state.activeId);
  }, { once: true });
  target.append(message, button);
}

function renderDetail(id) {
  const n = normalizeId(id);
  let tx = getTx(n);

  if (!tx) {
    const light = state.index.find(e => e.id === n);
    if (light) {
      tx = toViewModel(light);
      setDetailOpen(true);
      fillDetailHeader(tx);
      showSkeleton();
      ensureFullTx(n)
        .then(full => {
          if (full && state.activeId === n) {
            renderDetail(n);
          } else if (!full && state.activeId === n) {
            showDetailLoadError();
          }
        })
        .catch(() => {
          if (state.activeId !== n) return;
          showDetailLoadError();
        });
      return;
    }
    setDetailOpen(true);
    showDetailLoadError();
    return;
  }

  setDetailOpen(true);
  fillDetailHeader(tx);
  fillDetail(tx);
  $('content').scrollTo({ top: 0, behavior: 'smooth' });
}

function switchTab(tab) {
  if (tab === 'detail') {
    if (state.activeId !== null && state.activeId !== undefined) {
      setDetailOpen(true);
    } else {
      // The detail tab may be opened before a transmitter is selected; keep
      // the welcome screen visible rather than displaying an empty detail card.
      setActiveTab('detail');
    }
    return;
  }

  setDetailOpen(false);
  setActiveTab('list');
}

function fillDetailHeader(tx) {
  $('detName').textContent = tx.name || tx.arabicName || '';
  $('detArabic').textContent = tx.name && tx.arabicName && tx.name !== tx.arabicName ? tx.arabicName : '';
  $('detName').style.direction = 'rtl';
  $('detId').textContent = t('detId', tx.id);
  $('detName').style.direction = 'rtl';
  $('detArabic').style.direction = 'rtl';
  updateFavUi(tx.id);
}


function openSidebar() {
  $('sidebar').classList.add('open');
  $('drawerOverlay').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeSidebar() {
  $('sidebar').classList.remove('open');
  $('drawerOverlay').classList.remove('active');
  document.body.style.overflow = '';
}

function initEvents() {
  $('tabTransmitters') && $('tabTransmitters').addEventListener('click', () => switchTab('list'));
  $('tabDetail') && $('tabDetail').addEventListener('click', () => switchTab('detail'));

  $('btnMenu').addEventListener('click', openSidebar);

  $('drawerOverlay').addEventListener('click', closeSidebar);

  $('btnBack') && $('btnBack').addEventListener('click', () => {
    switchTab('list');
  });


  let _searchDebounceTimer = null;
  $('searchInput').addEventListener('input', (e) => {
    state.query = e.target.value;
    $('searchClear').style.display = state.query ? 'block' : 'none';
    $('searchWrap').classList.toggle('has-value', !!state.query);
    clearTimeout(_searchDebounceTimer);
    _searchDebounceTimer = setTimeout(() => {
      renderTransmitterList();
    }, 120);
  });

  $('searchClear').addEventListener('click', () => {
    $('searchInput').value = '';
    state.query = '';
    $('searchClear').style.display = 'none';
    $('searchWrap').classList.remove('has-value');
    clearTimeout(_searchDebounceTimer);
    renderTransmitterList();
    $('searchInput').focus();
  });

  document.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach(c => {
        const active = c === chip;
        c.classList.toggle('active', active);
        c.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      renderTransmitterList();
    });
  });


  $('btnShowAll').addEventListener('click', () => {
    state.showFav = false;
    state.filter = 'all';
    state.query = '';
    $('searchInput').value = '';
    $('searchClear').style.display = 'none';
    $('searchWrap').classList.remove('has-value');
    document.querySelectorAll('.filter-chip').forEach(c => { const active = c.id === 'filterAll'; c.classList.toggle('active', active); c.setAttribute('aria-pressed', active ? 'true' : 'false'); });
    updateFavUi(state.activeId);
    renderTransmitterList();
  });

  const favBtn = $('btnShowFav');
  if (favBtn) {
    favBtn.addEventListener('click', () => {
      state.showFav = !state.showFav;
      if (state.showFav) {
        state.query = '';
        state.filter = 'all';
        const si = $('searchInput');
        if (si) si.value = '';
        const sc = $('searchClear');
        if (sc) sc.style.display = 'none';
        const sw = $('searchWrap');
        if (sw) sw.classList.remove('has-value');
        document.querySelectorAll('.filter-chip').forEach(c => { const active = c.id === 'filterAll'; c.classList.toggle('active', active); c.setAttribute('aria-pressed', active ? 'true' : 'false'); });
      }
      updateFavUi(state.activeId);
      renderTransmitterList();
      if (state.showFav && state.favorites.size) {
        ensureFavoritesLoaded()
          .catch(() => {})
          .finally(() => { renderTransmitterList({ keepPos: true }); updateFavUi(state.activeId); });
      }
    });
  }

  const detFav = $('detFavBtn');
  if (detFav) {
    detFav.addEventListener('click', () => {
      if (state.activeId === null || state.activeId === undefined) return;
      toggleFavorite(state.activeId);
    });
  }



  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSidebar();
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      $('searchInput').focus();
      if (window.innerWidth <= 768) switchTab('list');
    }
  });
}

