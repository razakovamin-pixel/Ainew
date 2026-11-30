function applyLang() {
  document.documentElement.lang = 'ar';
  document.documentElement.dir = 'rtl';
  const setText=(id,value)=>{const el=$(id);if(el && value!==undefined)el.textContent=value;};
  const setAttr=(id,attr,value)=>{const el=$(id);if(el && value)el.setAttribute(attr,value);};
  const title=$('appTitle'); if(title) title.textContent='علم الرجال';
  setText('appSubtitle',t('appSubtitle'));
  setAttr('btnMenu','aria-label',t('menuAria')); setAttr('btnSort','title',t('sortTitle'));
  const lt=document.querySelector('.loading-title'); if(lt)lt.textContent=t('loadingTitle');
  const ls=document.querySelector('.loading-subtitle'); if(ls)ls.textContent=t('loadingSubtitle');
  setText('tabTransmittersLabel',t('tabTransmittersLabel')); setText('tabDetailLabel',t('tabDetailLabel'));
  setAttr('tabTransmitters','aria-label',t('tabTransmittersLabel')); setAttr('tabDetail','aria-label',t('tabDetailLabel'));
  const si=$('searchInput'); if(si){si.placeholder=t('searchPlaceholder');si.setAttribute('aria-label',t('searchInputAria'));}
  setAttr('searchClear','aria-label',t('clearAria')); setAttr('btnCollapseFilters','title',t('collapseTitle'));
  setText('filterAll',t('filterAll')); setText('filterEvaluations',t('filterEvaluations')); setText('filterKunya',t('filterKunya')); setText('filterNisba',t('filterNisba')); setText('filterLaqab',t('filterLaqab'));
  setText('allLabel',t('allLabel')); setText('backLabel',t('backLabel'));
  setText('scShiaLabel',t('scShiaLabel')); setText('secBioLabel',t('secBioLabel'));
  setText('secOriginalBioLabel',t('secOriginalBioLabel')); setText('secMetadataLabel',t('secMetadataLabel')); setText('secAnalysisLabel',t('secAnalysisLabel')); 
  setText('secSourcesLabel',t('secSourcesLabel')); setText('secEvaluationsLabel',t('secEvaluationsLabel')); setText('secIdentifiersLabel',t('secIdentifiersLabel')); setText('secRelationshipsLabel',t('secRelationshipsLabel')); setText('teachersLabel',t('teachersLabel')); setText('studentsLabel',t('studentsLabel')); setText('welcomeTitle',t('welcomeTitle'));
  setText('welcomeDesc',t('welcomeDesc')); setText('wsTotalLabel',t('wsTotalLabel')); setText('wsReviewLabel',t('wsReviewLabel'));
  setText('copyCardLabel',t('copyCard')); setText('favCountLabel',t('favLabel'));
  const sortKeys={'default':'sortDefault','name-az':'sortNameAz','name-za':'sortNameZa','sources-desc':'sortSourcesDesc'};
  document.querySelectorAll('.sort-opt').forEach(btn=>{const key=sortKeys[btn.dataset.sort];if(key)btn.textContent=t(key);});
  document.querySelectorAll('[data-i18n]').forEach(el=>{const k=el.getAttribute('data-i18n');if(t(k)!==undefined)el.textContent=t(k);});
  document.querySelectorAll('[data-i18n-title]').forEach(el=>{const k=el.getAttribute('data-i18n-title');if(t(k)!==undefined)el.title=t(k);});
  document.querySelectorAll('[data-i18n-aria]').forEach(el=>{const k=el.getAttribute('data-i18n-aria');if(t(k)!==undefined)el.setAttribute('aria-label',t(k));});
  applyFiltersCollapsed(); updateStats(); renderTransmitterList();
  if(state.activeId!==null)renderDetail(state.activeId);
}
