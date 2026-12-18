/* ==========================================================================
   app.js — Clínica de Estética (landing page + agendamento + painel admin)
   Depende de: services/api.js (window.Api). Lucide é opcional (ícones).
   ========================================================================== */
(function () {
  'use strict';

  /* ======================================================================
     1. UTILITÁRIOS
     ====================================================================== */
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const { toISODate, parseISODate, addDays, todayISO, isValidISODate, isValidTime, toMin, normalizePhone, phoneKey } = Api.utils;
  const CATEGORIES = Api.CATEGORIES;
  const STATUSES = Api.STATUSES;
  const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

  /** Imagem neutra usada quando uma URL falha ou está vazia */
  const PLACEHOLDER = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450" viewBox="0 0 600 450">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FAF6F3"/><stop offset="1" stop-color="#EEDAD6"/></linearGradient></defs>' +
    '<rect width="600" height="450" fill="url(#g)"/><g fill="none" stroke="#C5A059" stroke-width="6" stroke-linecap="round" opacity=".7">' +
    '<path d="M300 170c-30 40-30 70 0 110 30-40 30-70 0-110z"/><path d="M300 280c-50-10-80-40-90-80 50 5 80 30 90 80zM300 280c50-10 80-40 90-80-50 5-80 30-90 80z"/></g></svg>');

  /** Escapa HTML (todo conteúdo dinâmico passa por aqui → evita XSS) */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Aceita apenas URLs de imagem seguras (http/https/data:image) */
  const safeUrl = (u) => {
    const url = String(u || '').trim();
    if (/^https?:\/\//i.test(url) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) return url;
    if (/^[\w./-]+\.(png|jpe?g|webp|gif|svg)$/i.test(url)) return url; /* caminho relativo */
    return PLACEHOLDER;
  };
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const money = (v) => brl.format(Number(v) || 0);
  const fmtDate = (iso) => { if (!iso) return '—'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
  const weekdayOf = (iso) => WEEKDAYS[parseISODate(iso).getDay()];
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const isHex = (c) => /^#[0-9a-f]{6}$/i.test(String(c || ''));
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const stars = (n) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /** (11) 98765-4321 */
  function formatPhone(value) {
    const d = digits(value).slice(0, 11);
    if (d.length <= 2) return d.length ? `(${d}` : '';
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }
  /** Telefone internacional do WhatsApp (55 + DDD + número) exibido de forma amigável */
  function prettyWhatsapp(num) {
    const d = digits(num);
    const local = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
    return formatPhone(local);
  }
  const waLink = (number, text) => `https://wa.me/${digits(number)}${text ? '?text=' + encodeURIComponent(text) : ''}`;

  /** "1.234,56" | "180" | "R$ 99,90" → número */
  function parseMoney(v) {
    const s = String(v ?? '').replace(/R\$|\s/g, '');
    if (!s) return NaN;
    const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    return /^\d+(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : NaN;
  }

  /** sessionStorage tolerante a bloqueios */
  const session = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* ignora */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) { /* ignora */ } }
  };

  /** Atualiza ícones Lucide (silencioso se a CDN não carregou) */
  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try { window.lucide.createIcons(); } catch (e) { /* ignora */ }
    }
  }

  /** Define src com fallback limpo */
  function setImg(el, url) {
    if (!el) return;
    delete el.dataset.fallback;
    el.src = safeUrl(url);
  }
  /* Qualquer <img> que falhar recebe o placeholder (uma única vez) */
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && !el.dataset.fallback) {
      el.dataset.fallback = '1';
      el.src = PLACEHOLDER;
    }
  }, true);

  /* ======================================================================
     2. TOASTS, MODAIS E CONFIRMAÇÃO
     ====================================================================== */
  function toast(message, type = 'success') {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = `toast toast--${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = `<span class="toast__icon" aria-hidden="true">${type === 'error' ? '✕' : type === 'info' ? 'i' : '✓'}</span><span>${esc(message)}</span>`;
    box.appendChild(el);
    const remove = () => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 300); };
    const timer = setTimeout(remove, type === 'error' ? 5000 : 3600);
    el.addEventListener('click', () => { clearTimeout(timer); remove(); });
  }
  const errorMessage = (e) => (e && e.message) || 'Algo deu errado. Tente novamente.';

  const modalStack = [];
  function openModal(modal) {
    if (!modal || modal.classList.contains('is-open')) return;
    modal._opener = document.activeElement;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    modalStack.push(modal);
    document.body.classList.add('is-locked');
    refreshIcons();
    setTimeout(() => {
      const focusable = $('input:not([type="hidden"]):not([disabled]), select, textarea, button:not(.modal__close):not([data-close])', modal);
      if (focusable) focusable.focus({ preventScroll: true });
    }, 60);
  }
  function closeModal(modal) {
    if (!modal || !modal.classList.contains('is-open')) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    const i = modalStack.indexOf(modal);
    if (i > -1) modalStack.splice(i, 1);
    if (!modalStack.length && $('#admin').hidden) document.body.classList.remove('is-locked');
    if (typeof modal._onClose === 'function') { const fn = modal._onClose; modal._onClose = null; fn(); }
    if (modal._opener && document.contains(modal._opener)) modal._opener.focus({ preventScroll: true });
  }
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (closer) closeModal(closer.closest('.modal'));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modalStack.length) { closeModal(modalStack[modalStack.length - 1]); return; }
    if ($('#adminSidebar').classList.contains('is-open')) toggleAdminSidebar(false);
  });

  /** Diálogo de confirmação → Promise<boolean> */
  function confirmDialog({ title = 'Tem certeza?', message = '', confirmText = 'Confirmar', danger = true } = {}) {
    return new Promise((resolve) => {
      const modal = $('#confirmModal');
      $('#confirmTitle').textContent = title;
      $('#confirmMessage').textContent = message;
      const ok = $('#confirmOk');
      ok.textContent = confirmText;
      ok.className = `btn ${danger ? 'btn--danger' : 'btn--dark'}`;
      let result = false;
      const onOk = () => { result = true; closeModal(modal); };
      const onCancel = () => closeModal(modal);
      ok.addEventListener('click', onOk, { once: true });
      $('#confirmCancel').addEventListener('click', onCancel, { once: true });
      modal._onClose = () => { ok.removeEventListener('click', onOk); $('#confirmCancel').removeEventListener('click', onCancel); resolve(result); };
      openModal(modal);
    });
  }

  /** Erros de campo em formulários */
  function setError(form, name, msg) {
    const input = form.elements[name];
    const wrap = input && input.closest ? input.closest('.field') : null;
    if (!wrap) return;
    wrap.classList.add('has-error');
    let small = $('.field-error', wrap);
    if (!small) { small = document.createElement('small'); small.className = 'field-error'; wrap.appendChild(small); }
    small.textContent = msg;
  }
  function clearErrors(form) {
    $$('.has-error', form).forEach((w) => w.classList.remove('has-error'));
    $$('.field-error', form).forEach((s) => { s.textContent = ''; });
  }
  /** Aplica erros { campo: mensagem } e foca o primeiro */
  function showErrors(form, errors) {
    const keys = Object.keys(errors);
    keys.forEach((k) => setError(form, k, errors[k]));
    if (keys.length) {
      const first = form.elements[keys[0]];
      if (first && first.type !== 'hidden' && first.focus) first.focus();
      else if (first && first.closest) first.closest('fieldset, .field')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return keys.length === 0;
  }

  /* ======================================================================
     3. ESTADO GLOBAL + BRANDING (WHITE-LABEL)
     ====================================================================== */
  const state = {
    settings: null, services: [], reviews: [], gallery: [],
    serviceFilter: 'all', serviceQuery: '', galleryFilter: 'all', galleryItems: [], lightboxIndex: 0
  };

  function applyColors(colors) {
    const root = document.documentElement.style;
    const c = colors || {};
    if (isHex(c.rose)) root.setProperty('--rose', c.rose);
    if (isHex(c.roseSoft)) root.setProperty('--rose-soft', c.roseSoft);
    if (isHex(c.gold)) root.setProperty('--gold', c.gold);
    if (isHex(c.graphite)) root.setProperty('--graphite', c.graphite);
  }

  function applyBranding(s) {
    applyColors(s.colors);
    document.title = `${s.clinicName} | ${s.tagline || 'Clínica de Estética'}`;
    const values = {
      clinicName: s.clinicName,
      tagline: s.tagline,
      logoInitials: (s.logoInitials || s.clinicName || 'E').slice(0, 2),
      instagramHandle: '@' + (s.instagram || 'suaclinica')
    };
    $$('[data-bind]').forEach((el) => {
      const key = el.dataset.bind;
      if (key in values) el.textContent = values[key] || '';
    });
  }

  /* ======================================================================
     4. RENDERIZAÇÃO DA LANDING PAGE
     ====================================================================== */
  async function loadSiteData() {
    const [settings, services, reviews, gallery] = await Promise.all([
      Api.settings.get(), Api.list('services'), Api.list('reviews'), Api.list('gallery')
    ]);
    Object.assign(state, { settings, services, reviews, gallery });
  }

  async function renderSite() {
    try {
      await loadSiteData();
      applyBranding(state.settings);
      renderHero();
      renderHighlights();
      renderServiceFilters();
      renderServices();
      renderPrices();
      renderAbout();
      renderGallery();
      renderReviews();
      renderContact();
      renderInstagram();
      renderBookingServices();
      await refreshBookingAvailability();
      refreshIcons();
      observeReveal();
    } catch (e) {
      console.warn('Falha ao renderizar o site:', e);
      toast('Não foi possível carregar os dados do site.', 'error');
    }
  }

  const activeServices = () => state.services.filter((s) => s.active);

  function renderHero() {
    const s = state.settings;
    setImg($('#heroImage'), s.heroImage);
    $('#heroTitle').textContent = s.heroTitle || '';
    $('#heroSubtitle').textContent = s.heroSubtitle || '';
    $('#statServices').textContent = `${activeServices().length}+`;
    const approved = state.reviews.filter((r) => r.approved);
    const avg = approved.length ? approved.reduce((a, r) => a + Number(r.rating), 0) / approved.length : 5;
    $('#statRating').textContent = avg.toFixed(1).replace('.', ',');
  }

  function renderHighlights() {
    const list = activeServices();
    const featured = list.filter((s) => s.featured);
    const picks = featured.concat(list.filter((s) => !s.featured)).slice(0, 3);
    $('#highlightsGrid').innerHTML = picks.map((s, i) => `
      <a href="#agendar" class="highlight reveal" style="--delay:${i * 0.08}s" data-book="${esc(s.id)}">
        <img src="${esc(safeUrl(s.image))}" alt="" loading="lazy" />
        <div>
          <h3>${esc(s.name)}</h3>
          <p>${esc(s.duration)} min · <span class="highlight__price">${money(s.price)}</span></p>
        </div>
        <i data-lucide="arrow-right" class="highlight__arrow"></i>
      </a>`).join('');
  }

  function renderServiceFilters() {
    const used = new Set(activeServices().map((s) => s.category));
    if (state.serviceFilter !== 'all' && !used.has(state.serviceFilter)) state.serviceFilter = 'all';
    const chips = [['all', 'Todos']].concat(Object.entries(CATEGORIES).filter(([k]) => used.has(k)));
    $('#serviceFilters').innerHTML = chips.map(([key, label]) => `
      <button type="button" class="chip${state.serviceFilter === key ? ' is-active' : ''}" data-filter="${key}" role="tab" aria-selected="${state.serviceFilter === key}">${esc(label)}</button>`).join('');
  }

  const badgeHtml = (s, extra = '') => {
    if (s.badge === 'popular') return `<span class="badge badge--popular ${extra}"><i data-lucide="star"></i> Mais procurado</span>`;
    if (s.badge === 'promo') return `<span class="badge badge--promo ${extra}">Promoção</span>`;
    return '';
  };
  const priceHtml = (s) => `<span class="price">${s.oldPrice && s.oldPrice > s.price ? `<del>${money(s.oldPrice)}</del>` : ''}${money(s.price)}</span>`;

  /* ---------- Busca dinâmica de procedimentos ---------- */
  /** Palavras que as clientes usam (sinônimos, queixas, regiões do corpo) por procedimento */
  const SERVICE_TERMS = {
    'svc-limpeza': 'limpeza cravos espinhas acne poros oleosidade pele oleosa extracao rosto facial',
    'svc-microagulhamento': 'microagulhamento rugas cicatriz cicatrizes acne poros linhas finas colageno rejuvenescimento textura dermaroller',
    'svc-peeling': 'peeling acido manchas melasma clarear clareamento rosto renovacao textura acne',
    'svc-botox': 'botox toxina botulinica rugas linhas expressao testa pes de galinha olhos rejuvenescimento bruxismo suor',
    'svc-bioestimuladores': 'bioestimulador rugas colageno flacidez firmeza sustentacao sculptra radiesse rejuvenescimento',
    'svc-labial': 'preenchimento labial labios boca volume contorno acido hialuronico',
    'svc-pdo': 'fios pdo rugas lifting flacidez rosto sem cirurgia papada sustentacao',
    'svc-skinbooster': 'skinbooster rugas hidratacao pele seca vico brilho acido hialuronico linhas finas',
    'svc-clareamento-intimo': 'clareamento intimo virilha axila axilas manchas escuras regiao intima',
    'svc-laser': 'depilacao laser pelos pelo encravado foliculite axila virilha buco',
    'svc-cera': 'depilacao cera pelos pernas axila virilha buco',
    'svc-massagem': 'massagem relaxante relaxar estresse ansiedade tensao dor costas sono bem estar',
    'svc-drenagem': 'drenagem linfatica inchaco retencao liquido pernas leveza circulacao gestante',
    'svc-pos-operatorio': 'pre pos operatorio cirurgia plastica lipo abdominoplastia fibrose edema recuperacao',
    'svc-enzimas': 'enzimas gordura localizada barriga papada flacidez celulite emagrecer medidas',
    'svc-peim': 'peim vasinhos varizes pernas secagem microvasos',
    'svc-gluteo': 'gluteo maxx bumbum gluteos levantar empinar volume flacidez',
    'svc-gordura': 'gordura localizada celulite estrias barriga culote medidas emagrecer corpo flacidez'
  };
  /** Atalhos por objetivo (o que a cliente quer resolver) */
  const SERVICE_GOALS = [
    ['rugas', 'Rugas e linhas'], ['manchas', 'Manchas'], ['flacidez', 'Flacidez'], ['acne', 'Acne e cravos'],
    ['gordura', 'Gordura localizada'], ['celulite', 'Celulite e estrias'], ['pelos', 'Pelos'], ['relaxar', 'Relaxar']
  ];
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  /** Distância de edição limitada: tolera 1 erro de digitação (2 em palavras longas) */
  function nearWord(a, b) {
    if (a === b) return true;
    const max = a.length >= 7 ? 2 : a.length >= 4 ? 1 : 0;
    if (!max || Math.abs(a.length - b.length) > max) return false;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        best = Math.min(best, cur[j]);
      }
      if (best > max) return false;
      prev = cur;
    }
    return prev[b.length] <= max;
  }
  const serviceIndex = new Map();
  function serviceHaystack(s) {
    const key = [s.id, s.name, s.description, s.details, (s.benefits || []).join(' '), CATEGORIES[s.category] || '', SERVICE_TERMS[s.id] || ''].join(' | ');
    const hit = serviceIndex.get(s.id);
    if (hit && hit.key === key) return hit;
    const name = norm(s.name);
    const text = norm(key);
    const entry = { key, name, text, words: Array.from(new Set(text.split(' '))) };
    serviceIndex.set(s.id, entry);
    return entry;
  }
  /** Pontua o procedimento para a busca. Todas as palavras precisam combinar.
      fuzzy = combinou só por aproximação (erro de digitação). */
  function scoreService(s, query) {
    const terms = norm(query).split(' ').filter((t) => t.length > 1 || /\d/.test(t));
    if (!terms.length) return { score: 1, fuzzy: false };
    const h = serviceHaystack(s);
    const terms2 = norm(SERVICE_TERMS[s.id] || '');
    let score = 0, fuzzy = false;
    for (const t of terms) {
      if (h.name.split(' ').some((w) => w.startsWith(t))) score += 10;
      else if ((' ' + terms2 + ' ').includes(' ' + t)) score += 7;
      else if (h.words.some((w) => w === t)) score += 5;
      else if (t.length >= 4 && h.words.some((w) => w.startsWith(t))) score += 3;
      else if (h.words.some((w) => w.length >= 4 && nearWord(t, w))) { score += 1; fuzzy = true; }
      else return { score: 0, fuzzy };
    }
    return { score, fuzzy };
  }
  function filteredServices() {
    const q = state.serviceQuery || '';
    const base = activeServices().filter((s) => state.serviceFilter === 'all' || s.category === state.serviceFilter);
    if (!norm(q)) return base;
    let hits = base.map((s) => Object.assign({ s }, scoreService(s, q))).filter((x) => x.score > 0);
    /* Se há resultados exatos, não mostra os que vieram só por aproximação */
    if (hits.some((x) => !x.fuzzy)) hits = hits.filter((x) => !x.fuzzy);
    return hits.sort((a, b) => b.score - a.score).map((x) => x.s);
  }
  /** Destaca no texto as palavras buscadas (seguro: escapa antes) */
  function highlight(text) {
    const terms = norm(state.serviceQuery || '').split(' ').filter((t) => t.length > 1);
    const safe = esc(text);
    if (!terms.length) return safe;
    const plain = String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const marks = [];
    terms.forEach((t) => { let i = plain.indexOf(t); while (i > -1) { marks.push([i, i + t.length]); i = plain.indexOf(t, i + t.length); } });
    if (!marks.length) return safe;
    marks.sort((a, b) => a[0] - b[0]);
    let out = '', pos = 0;
    marks.forEach(([a, b]) => { if (a < pos) return; out += esc(String(text).slice(pos, a)) + '<mark>' + esc(String(text).slice(a, b)) + '</mark>'; pos = b; });
    return out + esc(String(text).slice(pos));
  }
  function renderServiceSearchMeta(count) {
    const q = (state.serviceQuery || '').trim();
    const cat = state.serviceFilter !== 'all' ? ` em ${CATEGORIES[state.serviceFilter]}` : '';
    $('#serviceSearchMeta').innerHTML = q || state.serviceFilter !== 'all'
      ? `<span>${count} procedimento${count === 1 ? '' : 's'}${q ? ` para “${esc(q)}”` : ''}${cat}</span><button type="button" class="link-btn" id="serviceSearchClear">Limpar filtros</button>`
      : `<span>${count} procedimentos</span>`;
    $('#serviceSearchClearX').hidden = !q;
    $$('#serviceGoals .goal').forEach((g) => { const on = norm(q) === g.dataset.goal; g.classList.toggle('is-active', on); g.setAttribute('aria-pressed', String(on)); });
  }

  function renderServices() {
    const list = filteredServices();
    renderServiceSearchMeta(list.length);
    $('#servicesGrid').innerHTML = list.length ? list.map((s, i) => `
      <article class="service-card" style="animation-delay:${Math.min(i, 8) * 0.06}s">
        <div class="service-card__media" data-details="${esc(s.id)}" role="button" tabindex="0" aria-label="Ver detalhes de ${esc(s.name)}">
          <img src="${esc(safeUrl(s.image))}" alt="${esc(s.name)}" loading="lazy" />
          <span class="service-card__cat">${esc(CATEGORIES[s.category] || s.category)}</span>
          ${badgeHtml(s, 'badge--float')}
        </div>
        <div class="service-card__body">
          <h3 class="service-card__title"><button type="button" class="service-card__link" data-details="${esc(s.id)}">${highlight(s.name)}</button></h3>
          <p class="service-card__desc">${highlight(s.description)}</p>
          <div class="service-card__meta">
            <span class="service-card__duration"><i data-lucide="clock"></i> ${esc(s.duration)} min</span>
            ${priceHtml(s)}
          </div>
          <div class="service-card__actions">
            <button type="button" class="btn btn--outline" data-details="${esc(s.id)}">
              <i data-lucide="info"></i> Ver detalhes
            </button>
            <button type="button" class="btn btn--dark" data-book="${esc(s.id)}">
              <i data-lucide="calendar-check"></i> Agendar
            </button>
          </div>
        </div>
      </article>`).join('')
      : (state.serviceQuery
        ? `<div class="empty-state"><i data-lucide="search-x"></i><p>Não encontramos “${esc(state.serviceQuery)}”${state.serviceFilter !== 'all' ? ` em ${esc(CATEGORIES[state.serviceFilter])}` : ''}.</p>
            <p class="muted">Tente outra palavra (ex.: rugas, manchas, pelos) ou <a href="${esc(waLink(state.settings.whatsapp, `Olá! Estou procurando um procedimento para: ${state.serviceQuery}. Podem me ajudar?`))}" target="_blank" rel="noopener">pergunte pelo WhatsApp</a>.</p></div>`
        : `<div class="empty-state"><i data-lucide="sparkles"></i><p>Nenhum procedimento nesta categoria no momento.</p></div>`);
    refreshIcons();
  }

  function renderPrices() {
    const groups = Object.entries(CATEGORIES)
      .map(([key, label]) => ({ key, label, items: activeServices().filter((s) => s.category === key) }))
      .filter((g) => g.items.length);
    $('#priceBoard').innerHTML = groups.length ? groups.map((g, i) => `
      <div class="price-group reveal" style="--delay:${(i % 2) * 0.1}s">
        <h3 class="price-group__title">${esc(g.label)} <span>· ${g.items.length}</span></h3>
        ${g.items.map((s) => `
          <div class="price-row">
            <span class="price-row__name">${esc(s.name)} ${badgeHtml(s)}</span>
            <span class="price-row__info"><i data-lucide="clock"></i> ${esc(s.duration)} min</span>
            ${priceHtml(s)}
          </div>`).join('')}
      </div>`).join('')
      : `<div class="empty-state">Tabela de preços em atualização.</div>`;
  }

  function renderAbout() {
    const s = state.settings;
    const sp = s.specialist || {};
    $('#aboutStory').textContent = s.aboutStory || '';
    setImg($('#specialistPhoto'), sp.photo);
    $('#specialistPhoto').alt = sp.name ? `Foto de ${sp.name}` : 'Especialista';
    $('#specialistName').textContent = sp.name || '';
    $('#specialistRole').textContent = sp.role || '';
    $('#specialistBio').textContent = sp.bio || '';
    $('#specialistRegistry').textContent = sp.registry || 'Profissional habilitada';
    $('#specialistCerts').innerHTML = (sp.certifications || []).map((c) => `<li>${esc(c)}</li>`).join('');
  }

  function renderGallery() {
    const items = state.gallery.filter((g) => state.galleryFilter === 'all' || g.category === state.galleryFilter);
    state.galleryItems = items;
    $$('#galleryFilters .chip').forEach((c) => {
      const on = c.dataset.filter === state.galleryFilter;
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-selected', String(on));
    });
    $('#galleryGrid').innerHTML = items.length ? items.map((g, i) => `
      <button type="button" class="gallery-item" data-index="${i}" style="animation-delay:${Math.min(i, 10) * 0.05}s" aria-label="Ampliar imagem: ${esc(g.caption || 'galeria')}">
        <img src="${esc(safeUrl(g.url))}" alt="${esc(g.caption || '')}" loading="lazy" />
        <span class="gallery-item__caption"><i data-lucide="zoom-in"></i> ${esc(g.caption || '')}</span>
      </button>`).join('')
      : `<div class="empty-state"><i data-lucide="image"></i><p>Nenhuma imagem nesta categoria.</p></div>`;
    refreshIcons();
  }

  function renderReviews() {
    const approved = state.reviews.filter((r) => r.approved).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const avg = approved.length ? approved.reduce((a, r) => a + Number(r.rating), 0) / approved.length : 5;
    $('#reviewsAverage').textContent = avg.toFixed(1).replace('.', ',');
    $('#reviewsCount').textContent = approved.length;
    $('#reviewsTrack').innerHTML = approved.length ? approved.map((r) => `
      <article class="review-card">
        <i data-lucide="quote" class="review-card__quote"></i>
        <span class="stars" aria-label="Nota ${esc(r.rating)} de 5">${stars(Number(r.rating) || 5)}</span>
        <p class="review-card__text">“${esc(r.text)}”</p>
        <div class="review-card__author">
          <span class="avatar" aria-hidden="true">${esc(initials(r.name))}</span>
          <div><strong>${esc(r.name)}</strong><span>${esc(r.service || '')}</span></div>
        </div>
      </article>`).join('')
      : `<div class="empty-state">Seja a primeira a avaliar!</div>`;
    /* Select do formulário de avaliação */
    $('#rvService').innerHTML = `<option value="">Selecione…</option>` +
      activeServices().map((s) => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join('');
  }

  function renderContact() {
    const s = state.settings;
    $('#contactAddress').textContent = s.address || '';
    const phone = $('#contactPhone');
    phone.textContent = s.phone || '';
    phone.href = `tel:+55${digits(s.phone)}`;
    const wa = $('#contactWhatsapp');
    wa.textContent = prettyWhatsapp(s.whatsapp);
    wa.href = waLink(s.whatsapp);
    const mail = $('#contactEmail');
    mail.textContent = s.email || '';
    mail.href = `mailto:${s.email || ''}`;
    mail.closest('li').hidden = !s.email;

    /* Horários: segunda → domingo */
    const today = new Date().getDay();
    $('#hoursList').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => {
      const h = s.hours[d];
      return `<li class="${d === today ? 'is-today' : ''}"><span>${WEEKDAYS[d]}${d === today ? ' (hoje)' : ''}</span>${h ? `<span>${esc(h.open)} – ${esc(h.close)}</span>` : '<span class="closed">Fechado</span>'}</li>`;
    }).join('');

    /* Mapa (só recarrega se mudar) */
    const src = `https://www.google.com/maps?q=${encodeURIComponent(s.mapsQuery || s.address || '')}&output=embed`;
    const frame = $('#mapFrame');
    if (frame.dataset.src !== src) { frame.dataset.src = src; frame.src = src; }

    /* WhatsApp flutuante com mensagem padrão */
    $('#waFloat').href = waLink(s.whatsapp, `Olá! Vim pelo site da ${s.clinicName} e gostaria de mais informações. 😊`);
  }

  function renderInstagram() {
    const handle = state.settings.instagram || 'suaclinica';
    const url = `https://instagram.com/${encodeURIComponent(handle)}`;
    $('#instaFollowBtn').href = url;
    const pool = state.gallery.map((g) => g.url).concat(activeServices().map((s) => s.image));
    const unique = Array.from(new Set(pool)).slice(0, 6);
    $('#instaGrid').innerHTML = unique.map((src, i) => `
      <a class="insta__item" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Ver publicação ${i + 1} no Instagram">
        <img src="${esc(safeUrl(src))}" alt="" loading="lazy" />
        <span class="insta__overlay"><i data-lucide="heart"></i> ${120 + i * 37}</span>
      </a>`).join('');
  }

  /* ======================================================================
     5. HEADER, NAVEGAÇÃO E ANIMAÇÕES
     ====================================================================== */
  function initHeader() {
    const header = $('#siteHeader');
    const toggle = $('#navToggle');
    const menu = $('#mobileNav');
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 20 || document.body.classList.contains('booking-only'));
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    const setMenu = (open) => {
      menu.hidden = !open;
      header.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
      toggle.innerHTML = `<i data-lucide="${open ? 'x' : 'menu'}"></i>`;
      refreshIcons();
    };
    toggle.addEventListener('click', () => setMenu(menu.hidden));
    menu.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
    window.addEventListener('resize', debounce(() => { if (window.innerWidth >= 1100 && !menu.hidden) setMenu(false); }, 150));

    /* Link ativo conforme a seção visível */
    if ('IntersectionObserver' in window) {
      const links = $$('.nav__link');
      const spy = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const id = entry.target.id === 'avaliacoes' ? 'resultados' : entry.target.id;
          links.forEach((l) => l.classList.toggle('is-active', l.getAttribute('href') === `#${id}`));
        });
      }, { rootMargin: '-45% 0px -50% 0px' });
      $$('main section[id]').forEach((s) => spy.observe(s));
    }
  }

  let revealObserver = null;
  function observeReveal() {
    const items = $$('.reveal:not(.is-visible)');
    if (!('IntersectionObserver' in window)) { items.forEach((el) => el.classList.add('is-visible')); return; }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) { entry.target.classList.add('is-visible'); revealObserver.unobserve(entry.target); }
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    }
    items.forEach((el) => revealObserver.observe(el));
  }

  function initSiteInteractions() {
    /* Filtro de serviços */
    $('#serviceFilters').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.serviceFilter = chip.dataset.filter;
      $$('#serviceFilters .chip').forEach((c) => {
        const on = c === chip;
        c.classList.toggle('is-active', on);
        c.setAttribute('aria-selected', String(on));
      });
      renderServices();
    });
    /* Busca dinâmica */
    const search = $('#serviceSearch');
    const goToResults = () => { if (window.matchMedia('(max-width: 767px)').matches) $('#serviceSearchMeta').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    search.addEventListener('input', debounce(() => { state.serviceQuery = search.value; renderServices(); }, 120));
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { search.value = ''; state.serviceQuery = ''; renderServices(); }
      if (e.key === 'Enter') { e.preventDefault(); state.serviceQuery = search.value; renderServices(); search.blur(); goToResults(); }
    });
    $('#serviceSearchClearX').addEventListener('click', () => { search.value = ''; state.serviceQuery = ''; renderServices(); search.focus(); });
    $('#serviceGoals').innerHTML = SERVICE_GOALS.map(([k, l]) => `<button type="button" class="goal" data-goal="${k}" aria-pressed="false">${esc(l)}</button>`).join('');
    $('#serviceGoals').addEventListener('click', (e) => {
      const g = e.target.closest('.goal');
      if (!g) return;
      const on = norm(state.serviceQuery) === g.dataset.goal;
      state.serviceQuery = on ? '' : g.dataset.goal;
      search.value = state.serviceQuery;
      renderServices();
    });
    $('#serviceSearchMeta').addEventListener('click', (e) => {
      if (!e.target.closest('#serviceSearchClear')) return;
      search.value = ''; state.serviceQuery = ''; state.serviceFilter = 'all';
      renderServiceFilters(); renderServices();
    });
    /* Filtro da galeria */
    $('#galleryFilters').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.galleryFilter = chip.dataset.filter;
      renderGallery();
    });
    /* "Agendar este serviço" (cards, destaques e janela de detalhes) */
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-book]');
      if (!btn) return;
      e.preventDefault();
      const modal = btn.closest('#serviceModal');
      if (modal) closeModal(modal);
      preselectService(btn.dataset.book);
    });
    /* Abrir a janela de detalhes do procedimento */
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-details]');
      if (!el) return;
      e.preventDefault();
      openServiceDetails(el.dataset.details);
    });
    document.addEventListener('keydown', (e) => {
      const el = e.target.closest && e.target.closest('.service-card__media[data-details]');
      if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openServiceDetails(el.dataset.details); }
    });
    /* Link direto: #procedimento-<id> */
    const openFromHash = () => {
      const m = location.hash.match(/^#procedimento-(.+)$/);
      if (m) openServiceDetails(decodeURIComponent(m[1]));
    };
    window.addEventListener('hashchange', openFromHash);
    setTimeout(openFromHash, 0);
    /* Lightbox */
    $('#galleryGrid').addEventListener('click', (e) => {
      const item = e.target.closest('.gallery-item');
      if (item) openLightbox(Number(item.dataset.index));
    });
    $('#lightboxPrev').addEventListener('click', () => stepLightbox(-1));
    $('#lightboxNext').addEventListener('click', () => stepLightbox(1));
    document.addEventListener('keydown', (e) => {
      if (!$('#lightbox').classList.contains('is-open')) return;
      if (e.key === 'ArrowLeft') stepLightbox(-1);
      if (e.key === 'ArrowRight') stepLightbox(1);
    });
    /* Carrossel de avaliações */
    const track = $('#reviewsTrack');
    const scrollByCard = (dir) => {
      const card = track.firstElementChild;
      const amount = card ? card.getBoundingClientRect().width + 20 : track.clientWidth;
      track.scrollBy({ left: dir * amount, behavior: 'smooth' });
    };
    $('#reviewsPrev').addEventListener('click', () => scrollByCard(-1));
    $('#reviewsNext').addEventListener('click', () => scrollByCard(1));
    track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); scrollByCard(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); scrollByCard(1); }
    });

    $('#footerYear').textContent = new Date().getFullYear();
  }

  function openLightbox(index) {
    if (!state.galleryItems.length) return;
    state.lightboxIndex = index;
    showLightboxImage();
    openModal($('#lightbox'));
  }
  function stepLightbox(dir) {
    const n = state.galleryItems.length;
    if (!n) return;
    state.lightboxIndex = (state.lightboxIndex + dir + n) % n;
    showLightboxImage();
  }
  function showLightboxImage() {
    const item = state.galleryItems[state.lightboxIndex];
    if (!item) return;
    setImg($('#lightboxImg'), item.url);
    $('#lightboxImg').alt = item.caption || 'Imagem da galeria';
    const tag = item.category === 'resultados' ? ' · Resultado autorizado pela cliente' : '';
    $('#lightboxCaption').textContent = `${item.caption || ''}${tag}`;
  }

  /* ======================================================================
     6. AGENDAMENTO INTELIGENTE
     ====================================================================== */
  const now0 = new Date();
  const booking = { serviceId: '', date: '', time: '', coupon: null, viewYear: now0.getFullYear(), viewMonth: now0.getMonth() };
  const bookingForm = () => $('#bookingForm');
  const selectedService = () => state.services.find((s) => s.id === booking.serviceId && s.active) || null;

  function renderBookingServices() {
    const select = $('#bkService');
    const current = booking.serviceId;
    const groups = Object.entries(CATEGORIES).map(([key, label]) => {
      const items = activeServices().filter((s) => s.category === key);
      if (!items.length) return '';
      return `<optgroup label="${esc(label)}">${items.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} — ${s.duration} min · ${money(s.price)}</option>`).join('')}</optgroup>`;
    }).join('');
    select.innerHTML = `<option value="">Selecione um procedimento…</option>${groups}`;
    if (current && selectedService()) select.value = current;
    else { booking.serviceId = ''; booking.time = ''; }
  }

  /* ---------- Aba (janela) de detalhes de cada procedimento ---------- */
  function openServiceDetails(id) {
    const s = state.services.find((x) => x.id === id && x.active);
    if (!s) return;
    const modal = $('#serviceModal');
    $('#serviceModalBody').innerHTML = `
      <div class="svc-detail__media">
        <img src="${esc(safeUrl(s.image))}" alt="${esc(s.name)}" />
        <span class="service-card__cat">${esc(CATEGORIES[s.category] || s.category)}</span>
      </div>
      <div class="svc-detail__body">
        <h2 id="serviceModalTitle" class="modal__title">${esc(s.name)} ${badgeHtml(s)}</h2>
        <p class="svc-detail__lead">${esc(s.description)}</p>
        ${s.details ? `<p>${esc(s.details)}</p>` : ''}
        ${(s.benefits || []).length ? `
          <h3 class="svc-detail__subtitle">Benefícios</h3>
          <ul class="svc-detail__benefits">${s.benefits.map((b) => `<li><i data-lucide="check-circle-2"></i> ${esc(b)}</li>`).join('')}</ul>` : ''}
        <div class="svc-detail__facts">
          <div><i data-lucide="clock"></i><span>Duração</span><strong>${esc(s.duration)} min</strong></div>
          ${s.sessions ? `<div><i data-lucide="repeat"></i><span>Sessões</span><strong>${esc(s.sessions)}</strong></div>` : ''}
          <div><i data-lucide="wallet"></i><span>Investimento</span><strong>${priceHtml(s)}</strong></div>
        </div>
        <p class="svc-detail__note muted">Todo procedimento começa com uma avaliação individual para montar o seu protocolo personalizado.</p>
        <div class="modal__actions">
          <button type="button" class="btn btn--outline" data-close>Voltar</button>
          <button type="button" class="btn btn--gold" data-book="${esc(s.id)}"><i data-lucide="calendar-check"></i> Agendar este procedimento</button>
        </div>
      </div>`;
    refreshIcons();
    openModal(modal);
    if (location.hash !== '#procedimento-' + s.id) history.replaceState(null, '', '#procedimento-' + s.id);
    modal._onClose = () => { if (location.hash.startsWith('#procedimento-')) history.replaceState(null, '', '#servicos'); };
  }

  function preselectService(id) {
    const service = state.services.find((s) => s.id === id && s.active);
    if (!service) return;
    $('#bkService').value = id;
    onServiceChange();
    $('#agendar').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`${service.name} selecionado. Escolha a data e o horário.`, 'info');
  }

  async function onServiceChange() {
    booking.serviceId = $('#bkService').value;
    booking.time = '';
    clearFieldError('serviceId');
    /* Revalida cupom com o novo preço */
    if (booking.coupon) {
      const svc = selectedService();
      if (svc) {
        try { booking.coupon = await Api.coupons.validate(booking.coupon.code, svc.price); setCouponFeedback(`Cupom ${booking.coupon.code} aplicado: −${money(booking.coupon.discount)}`, 'success'); }
        catch (e) { removeCoupon(); }
      }
    }
    await refreshBookingAvailability();
  }

  function clearFieldError(name) {
    const input = bookingForm().elements[name];
    const wrap = input && input.closest('.field');
    if (wrap) { wrap.classList.remove('has-error'); const s = $('.field-error', wrap); if (s) s.textContent = ''; }
  }

  async function refreshBookingAvailability() {
    await renderCalendar();
    await renderSlots();
    updateSummary();
  }

  async function renderCalendar() {
    const { viewYear: y, viewMonth: m } = booking;
    const settings = state.settings;
    const today = new Date();
    const maxDate = addDays(today, settings.bookingWindowDays || 60);
    const map = await Api.booking.getMonthAvailability(y, m, booking.serviceId);
    const first = new Date(y, m, 1);
    const days = new Date(y, m + 1, 0).getDate();
    const todayIso = todayISO();

    $('#calTitle').textContent = first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    $('#calPrev').disabled = y === today.getFullYear() && m === today.getMonth();
    $('#calNext').disabled = new Date(y, m + 1, 1) > maxDate;

    let html = '';
    for (let i = 0; i < first.getDay(); i++) html += '<span aria-hidden="true"></span>';
    for (let d = 1; d <= days; d++) {
      const iso = toISODate(new Date(y, m, d));
      const status = map[iso];
      const disabled = status !== 'open';
      const label = { open: 'disponível', closed: 'fechado', full: 'sem horários', out: 'indisponível' }[status] || '';
      html += `<button type="button" class="cal-day${iso === todayIso ? ' is-today' : ''}${iso === booking.date ? ' is-selected' : ''}" data-date="${iso}" ${disabled ? 'disabled' : ''} aria-pressed="${iso === booking.date}" aria-label="${d} de ${first.toLocaleDateString('pt-BR', { month: 'long' })}, ${label}">${d}</button>`;
    }
    $('#calGrid').innerHTML = html;

    /* Se a data escolhida deixou de estar disponível, limpa */
    if (booking.date && map[booking.date] !== undefined && map[booking.date] !== 'open') {
      booking.date = '';
      booking.time = '';
    }
  }

  async function renderSlots() {
    const grid = $('#slotsGrid');
    const label = $('#slotsLabel');
    const svc = selectedService();
    if (!svc) { label.textContent = 'Horários disponíveis'; grid.innerHTML = '<p class="slots__empty">Selecione um procedimento para ver os horários.</p>'; return; }
    if (!booking.date) { label.textContent = 'Horários disponíveis'; grid.innerHTML = '<p class="slots__empty">Escolha uma data no calendário.</p>'; return; }

    const slots = await Api.booking.getSlots(booking.date, svc.id);
    label.textContent = `Horários para ${fmtDate(booking.date)} (${weekdayOf(booking.date).toLowerCase()})`;
    if (!slots.length || !slots.some((s) => s.available)) {
      booking.time = '';
      grid.innerHTML = '<p class="slots__empty">Não há horários livres neste dia para este procedimento. Tente outra data.</p>';
      return;
    }
    if (booking.time && !slots.some((s) => s.time === booking.time && s.available)) booking.time = '';
    const reasons = { booked: 'Horário reservado', blocked: 'Horário bloqueado', past: 'Horário já passou' };
    grid.innerHTML = slots.map((s) => `
      <button type="button" class="slot${s.time === booking.time ? ' is-selected' : ''}" data-time="${s.time}" role="option" aria-selected="${s.time === booking.time}" ${s.available ? '' : `disabled title="${reasons[s.reason] || 'Indisponível'}"`}>${s.time}</button>`).join('');
  }

  function updateSummary() {
    const form = bookingForm();
    const svc = selectedService();
    form.elements.date.value = booking.date;
    form.elements.time.value = booking.time;
    $('#sumService').textContent = svc ? svc.name : '—';
    $('#sumDuration').textContent = svc ? `${svc.duration} min` : '—';
    $('#sumDate').textContent = booking.date ? fmtDate(booking.date) : '—';
    $('#sumTime').textContent = booking.time || '—';
    const subtotal = svc ? svc.price : 0;
    const discount = svc && booking.coupon ? booking.coupon.discount : 0;
    $('#sumSubtotal').textContent = money(subtotal);
    $('#sumDiscountRow').hidden = !discount;
    $('#sumCouponCode').textContent = booking.coupon ? `(${booking.coupon.code})` : '';
    $('#sumDiscount').textContent = `− ${money(discount)}`;
    $('#sumTotal').textContent = money(Math.max(subtotal - discount, 0));
  }

  function setCouponFeedback(msg, type) {
    const el = $('#couponFeedback');
    el.textContent = msg;
    el.className = `coupon__feedback${type ? ' is-' + type : ''}`;
  }
  function removeCoupon() {
    booking.coupon = null;
    $('#bkCoupon').value = '';
    $('#bkCoupon').disabled = false;
    $('#applyCouponBtn').textContent = 'Aplicar';
    setCouponFeedback('', '');
    updateSummary();
  }

  async function applyCoupon() {
    if (booking.coupon) { removeCoupon(); toast('Cupom removido.', 'info'); return; }
    const input = $('#bkCoupon');
    const code = input.value.trim().toUpperCase();
    input.value = code;
    clearFieldError('coupon');
    if (!code) { setCouponFeedback('Digite o código do cupom.', 'error'); return; }
    const svc = selectedService();
    if (!svc) { setCouponFeedback('Selecione um procedimento antes de aplicar o cupom.', 'error'); return; }
    try {
      booking.coupon = await Api.coupons.validate(code, svc.price);
      input.disabled = true;
      $('#applyCouponBtn').textContent = 'Remover';
      const desc = booking.coupon.type === 'percent' ? `${booking.coupon.value}% OFF` : `${money(booking.coupon.value)} OFF`;
      setCouponFeedback(`✓ Cupom ${booking.coupon.code} aplicado (${desc}): −${money(booking.coupon.discount)}`, 'success');
      updateSummary();
    } catch (e) {
      booking.coupon = null;
      setCouponFeedback(errorMessage(e), 'error');
      updateSummary();
    }
  }

  function buildWhatsappMessage(appt) {
    const s = state.settings;
    const lines = [
      `Olá! Gostaria de confirmar meu agendamento na *${s.clinicName}* ✨`,
      '',
      `👤 *Nome:* ${appt.clientName}`,
      `📱 *Telefone:* ${formatPhone(appt.phone)}`,
      `💆 *Serviço:* ${appt.serviceName} (${appt.duration} min)`,
      `📅 *Data:* ${fmtDate(appt.date)} (${weekdayOf(appt.date).toLowerCase()})`,
      `⏰ *Horário:* ${appt.time}`
    ];
    if (appt.coupon) lines.push(`🎟️ *Cupom:* ${appt.coupon} (−${money(appt.discount)})`);
    lines.push(`💰 *Valor final:* ${money(appt.finalPrice)}`, '', `Protocolo: #${appt.id.slice(-6).toUpperCase()}`);
    return lines.join('\n');
  }

  function initBooking() {
    const form = bookingForm();
    const phone = $('#bkPhone');
    phone.addEventListener('input', () => { phone.value = formatPhone(phone.value); clearFieldError('phone'); });
    $('#bkName').addEventListener('input', () => clearFieldError('clientName'));
    $('#bkService').addEventListener('change', onServiceChange);

    $('#calPrev').addEventListener('click', async () => {
      booking.viewMonth--; if (booking.viewMonth < 0) { booking.viewMonth = 11; booking.viewYear--; }
      await renderCalendar();
    });
    $('#calNext').addEventListener('click', async () => {
      booking.viewMonth++; if (booking.viewMonth > 11) { booking.viewMonth = 0; booking.viewYear++; }
      await renderCalendar();
    });
    $('#calGrid').addEventListener('click', async (e) => {
      const day = e.target.closest('.cal-day');
      if (!day || day.disabled) return;
      booking.date = day.dataset.date;
      booking.time = '';
      clearFieldError('date');
      $$('.cal-day', $('#calGrid')).forEach((b) => { const on = b === day; b.classList.toggle('is-selected', on); b.setAttribute('aria-pressed', String(on)); });
      await renderSlots();
      updateSummary();
    });
    $('#slotsGrid').addEventListener('click', (e) => {
      const slot = e.target.closest('.slot');
      if (!slot || slot.disabled) return;
      booking.time = slot.dataset.time;
      clearFieldError('time');
      $$('.slot', $('#slotsGrid')).forEach((b) => { const on = b === slot; b.classList.toggle('is-selected', on); b.setAttribute('aria-selected', String(on)); });
      updateSummary();
    });
    $('#applyCouponBtn').addEventListener('click', applyCoupon);
    $('#bkCoupon').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); } });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors(form);
      const name = $('#bkName').value.trim().replace(/\s+/g, ' ');
      const phoneDigits = digits(phone.value);
      const errors = {};
      if (name.length < 3 || !/^[\p{L}][\p{L}' .-]+$/u.test(name)) errors.clientName = 'Informe seu nome (apenas letras, mínimo 3 caracteres).';
      if (phoneDigits.length < 10 || phoneDigits.length > 11) errors.phone = 'Informe um telefone válido com DDD.';
      if (!selectedService()) errors.serviceId = 'Selecione um procedimento.';
      if (!booking.date) errors.date = 'Escolha uma data no calendário.';
      if (!booking.time) errors.time = 'Escolha um horário disponível.';
      const typedCoupon = $('#bkCoupon').value.trim();
      if (typedCoupon && !booking.coupon) errors.coupon = 'Clique em "Aplicar" para validar o cupom ou apague o código.';
      if (!showErrors(form, errors)) { toast('Revise os campos destacados.', 'error'); return; }

      const btn = $('#bookingSubmit');
      btn.disabled = true;
      try {
        const appt = await Api.booking.create({
          clientName: name, phone: phoneDigits, serviceId: booking.serviceId,
          date: booking.date, time: booking.time, coupon: booking.coupon ? booking.coupon.code : ''
        });
        const link = waLink(state.settings.whatsapp, buildWhatsappMessage(appt));
        window.open(link, '_blank', 'noopener');

        $('#successText').textContent = `${appt.serviceName} em ${fmtDate(appt.date)} às ${appt.time} — total ${money(appt.finalPrice)}. Finalize o envio da mensagem no WhatsApp para confirmarmos seu horário.`;
        $('#successWaBtn').href = link;
        openModal($('#successModal'));
        toast('Agendamento registrado com sucesso!');

        form.reset();
        removeCoupon();
        booking.serviceId = ''; booking.date = ''; booking.time = '';
        await refreshBookingAvailability();
      } catch (err) {
        if (err && err.field) setError(form, err.field, err.message);
        toast(errorMessage(err), 'error');
        if (err && err.field === 'time') { booking.time = ''; await refreshBookingAvailability(); }
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* ======================================================================
     7. AVALIAÇÃO ENVIADA PELO CLIENTE (fica pendente de moderação)
     ====================================================================== */
  function initReviewForm() {
    const form = $('#reviewForm');
    const ratingBox = $('#ratingInput');
    const setRating = (n) => {
      form.elements.rating.value = n;
      $$('button', ratingBox).forEach((b, i) => { b.classList.toggle('is-on', i < n); b.setAttribute('aria-checked', String(i + 1 === n)); });
    };
    ratingBox.innerHTML = [1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-label="${n} estrela${n > 1 ? 's' : ''}" data-rating="${n}">★</button>`).join('');
    ratingBox.addEventListener('click', (e) => { const b = e.target.closest('[data-rating]'); if (b) setRating(Number(b.dataset.rating)); });
    setRating(5);

    $('#openReviewBtn').addEventListener('click', () => { form.reset(); clearErrors(form); setRating(5); openModal($('#reviewModal')); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors(form);
      const data = {
        name: form.elements.name.value.trim(),
        service: form.elements.service.value,
        rating: Number(form.elements.rating.value),
        text: form.elements.text.value.trim()
      };
      const errors = {};
      if (data.name.length < 2) errors.name = 'Informe seu nome.';
      if (!data.service) errors.service = 'Selecione o procedimento.';
      if (data.text.length < 10) errors.text = 'Escreva pelo menos 10 caracteres.';
      if (!(data.rating >= 1 && data.rating <= 5)) errors.rating = 'Escolha uma nota.';
      if (!showErrors(form, errors)) return;
      try {
        await Api.create('reviews', Object.assign(data, { approved: false, date: todayISO() }));
        closeModal($('#reviewModal'));
        toast('Obrigada! Sua avaliação será publicada após moderação.');
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
  }

  /* ======================================================================
     8. PAINEL ADMINISTRATIVO
     ====================================================================== */
  const AUTH_KEY = 'clinica_admin_auth';
  const admin = { panel: 'dashboard', filter: { range: 'upcoming', date: '', status: '', q: '' }, reviewFilter: 'all' };

  function initAdmin() {
    if (Api.auth.remote) {
      $('#loginEmailField').hidden = false;
      $('#loginHint').textContent = 'Entre com o e-mail e a senha da sua conta de administradora.';
    }
    $('#openAdminBtn').addEventListener('click', () => {
      if (session.get(AUTH_KEY) === '1') showAdmin();
      else { $('#loginForm').reset(); clearErrors($('#loginForm')); openModal($('#loginModal')); }
    });

    $('#togglePassword').addEventListener('click', () => {
      const input = $('#loginPassword');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $('#togglePassword').innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}"></i>`;
      $('#togglePassword').setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
      refreshIcons();
    });

    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      clearErrors(form);
      const pwd = form.elements.password.value;
      const email = Api.auth.remote ? form.elements.email.value.trim() : '';
      if (Api.auth.remote && !email) { showErrors(form, { email: 'Digite seu e-mail.' }); return; }
      if (!pwd) { showErrors(form, { password: 'Digite a senha.' }); return; }
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      let ok = false;
      try { ok = await Api.settings.checkPassword(pwd, email); }
      catch (err) { if (err && err.field) showErrors(form, { [err.field]: err.message }); toast(errorMessage(err), 'error'); return; }
      finally { btn.disabled = false; }
      if (!ok) { showErrors(form, { password: Api.auth.remote ? 'E-mail ou senha incorretos.' : 'Senha incorreta.' }); toast(Api.auth.remote ? 'E-mail ou senha incorretos.' : 'Senha incorreta.', 'error'); return; }
      await renderSite();
      session.set(AUTH_KEY, '1');
      closeModal($('#loginModal'));
      showAdmin();
      toast('Bem-vinda ao painel!');
    });

    $$('.admin__link[data-panel]').forEach((btn) => btn.addEventListener('click', () => switchPanel(btn.dataset.panel)));
    $('#adminMenuBtn').addEventListener('click', () => toggleAdminSidebar(true));
    $('#adminOverlay').addEventListener('click', () => toggleAdminSidebar(false));
    $('#adminViewSite').addEventListener('click', hideAdmin);
    $('#adminLogout').addEventListener('click', async () => { session.del(AUTH_KEY); await Api.auth.logout(); hideAdmin(); await renderSite(); toast('Sessão encerrada.', 'info'); });
    $('#formModalForm').addEventListener('submit', onFormModalSubmit);
  }

  function toggleAdminSidebar(open) {
    $('#adminSidebar').classList.toggle('is-open', open);
    $('#adminOverlay').classList.toggle('is-open', open);
  }

  function showAdmin() {
    const el = $('#admin');
    el.hidden = false;
    document.body.classList.add('is-locked');
    $('#adminToday').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    switchPanel(admin.panel);
    updateCrmBadge();
  }

  async function hideAdmin() {
    $('#admin').hidden = true;
    toggleAdminSidebar(false);
    if (!modalStack.length) document.body.classList.remove('is-locked');
    await renderSite();
  }

  function switchPanel(name) {
    admin.panel = name;
    $$('.admin__link[data-panel]').forEach((b) => b.classList.toggle('is-active', b.dataset.panel === name));
    $$('.admin-panel').forEach((p) => p.classList.toggle('is-active', p.id === `panel-${name}`));
    const panel = $(`#panel-${name}`);
    $('#adminTitle').textContent = panel.dataset.title;
    toggleAdminSidebar(false);
    if (state.settings) applyColors(state.settings.colors); /* desfaz pré-visualização não salva */
    const renderers = { agenda: () => { const o = admin.agendaOpts || {}; admin.agendaOpts = null; return window.AgendaPanel.mount(o); }, crm: renderCrmAdmin, clients: renderClientsAdmin, finance: renderFinanceAdmin, dashboard: renderDashboard, services: renderServicesAdmin, coupons: renderCouponsAdmin, reviews: renderReviewsAdmin, gallery: renderGalleryAdmin, settings: renderSettingsAdmin };
    renderers[name]().catch((e) => { console.warn(e); toast('Erro ao carregar o painel.', 'error'); });
    $('.admin__content').scrollTop = 0;
  }

  /** Recarrega dados públicos em segundo plano (landing reflete na hora) */
  function syncSite() { renderSite(); }

  /* ---------- Modal de formulário genérico ---------- */
  let formModalHandler = null;
  function openFormModal({ title, body, submitText = 'Salvar', onSubmit, onOpen }) {
    $('#formModalTitle').textContent = title;
    $('#formModalBody').innerHTML = body;
    $('#formModalSubmit').textContent = submitText;
    formModalHandler = onSubmit;
    const form = $('#formModalForm');
    clearErrors(form);
    bindImageInputs(form);
    if (onOpen) onOpen(form);
    openModal($('#formModal'));
  }
  async function onFormModalSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    if (!formModalHandler) return;
    const btn = $('#formModalSubmit');
    btn.disabled = true;
    try {
      const result = await formModalHandler(form);
      if (result !== false) closeModal($('#formModal'));
    } catch (err) {
      if (err && err.field && form.elements[err.field]) setError(form, err.field, err.message);
      toast(errorMessage(err), 'error');
    } finally { btn.disabled = false; }
  }

  /* ---------- Campo de imagem (URL ou upload → base64 comprimido) ---------- */
  function imageField(name, value, label = 'Imagem') {
    const isData = /^data:image/.test(value || '');
    return `
      <div class="field field--full" data-image-input="${name}">
        <label for="img-${name}">${label}</label>
        <div class="image-input">
          <img class="image-input__preview" src="${esc(value ? safeUrl(value) : PLACEHOLDER)}" alt="Pré-visualização" />
          <div class="image-input__controls">
            <input type="hidden" name="${name}" value="${esc(value || '')}" />
            <input type="text" id="img-${name}" data-url-input value="${isData ? '' : esc(value || '')}" placeholder="${isData ? 'Imagem enviada do dispositivo ✓' : 'https://… (URL da imagem)'}" inputmode="url" />
            <label class="btn btn--ghost btn--sm"><i data-lucide="upload"></i> Enviar do dispositivo
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-file-input />
            </label>
            <small class="hint">Cole uma URL ou envie um arquivo (comprimido e salvo em base64).</small>
          </div>
        </div>
      </div>`;
  }

  function readImageFile(file, maxSize = 1100, quality = 0.82) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(png|jpe?g|webp)$/.test(file.type)) return reject(new Error('Envie uma imagem PNG, JPG ou WEBP.'));
      if (file.size > 8 * 1024 * 1024) return reject(new Error('Imagem muito grande (máximo 8 MB).'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function bindImageInputs(root) {
    $$('[data-image-input]', root).forEach((wrap) => {
      const hidden = $('input[type="hidden"]', wrap);
      const url = $('[data-url-input]', wrap);
      const file = $('[data-file-input]', wrap);
      const preview = $('.image-input__preview', wrap);
      url.addEventListener('input', debounce(() => {
        const v = url.value.trim();
        hidden.value = v;
        url.placeholder = 'https://… (URL da imagem)';
        setImg(preview, v || PLACEHOLDER);
      }, 300));
      file.addEventListener('change', async () => {
        const f = file.files && file.files[0];
        if (!f) return;
        try {
          const data = await readImageFile(f);
          hidden.value = data;
          url.value = '';
          url.placeholder = 'Imagem enviada do dispositivo ✓';
          setImg(preview, data);
          toast('Imagem carregada.', 'info');
        } catch (err) { toast(errorMessage(err), 'error'); }
        file.value = '';
      });
    });
  }
  const validImageValue = (v) => !v || safeUrl(v) !== PLACEHOLDER;

  /* ---------- Componentes ---------- */
  const switchHtml = (name, checked, label = '', attrs = '') => `
    <label class="switch"><input type="checkbox" ${name ? `name="${name}"` : ''} ${checked ? 'checked' : ''} ${attrs} /><span class="switch__track"></span>${label ? `<span>${esc(label)}</span>` : ''}</label>`;
  const statusBadge = (st) => {
    const cls = { pendente: 'warning', confirmado: 'info', concluido: 'success', cancelado: 'danger' }[st] || 'neutral';
    return `<span class="badge badge--${cls}">${esc(STATUSES[st] || st)}</span>`;
  };
  const statCard = (icon, value, label) => `
    <div class="stat"><span class="stat__icon"><i data-lucide="${icon}"></i></span><span class="stat__value">${value}</span><span class="stat__label">${esc(label)}</span></div>`;

  /* ---------- 8.0c Relacionamento com clientes (CRM) ---------- */
  /* Monta todo dia, sozinho, as listas de quem deve receber mensagem:
     manutenção/retorno, aniversário, clientes inativas e campanhas.
     O envio abre o WhatsApp com o texto pronto e registra na ficha da cliente
     (client.log) para não repetir. Estrutura pronta para ligar a API oficial depois. */

  /** Retorno recomendado (dias) por procedimento: usado quando o procedimento não tem "returnDays" salvo */
  const RETURN_DAYS = {
    'svc-limpeza': 40, 'svc-microagulhamento': 30, 'svc-peeling': 21, 'svc-botox': 150, 'svc-bioestimuladores': 60,
    'svc-labial': 270, 'svc-pdo': 365, 'svc-skinbooster': 30, 'svc-clareamento-intimo': 15, 'svc-laser': 40,
    'svc-cera': 25, 'svc-massagem': 30, 'svc-drenagem': 7, 'svc-pos-operatorio': 0, 'svc-enzimas': 15,
    'svc-peim': 30, 'svc-gluteo': 7, 'svc-gordura': 15
  };
  const returnDaysOf = (svc) => {
    if (!svc) return 0;
    if (svc.returnDays !== undefined && svc.returnDays !== null && svc.returnDays !== '') return Number(svc.returnDays) || 0;
    if (RETURN_DAYS[svc.id] !== undefined) return RETURN_DAYS[svc.id];
    return /c[ií]lios|lash|extens[aã]o/i.test(svc.name || '') ? 21 : 0;
  };

  const CRM_DEFAULTS = {
    inactiveDays: 90,
    birthdayCoupon: '',
    templates: {
      manutencao: 'Oi, {nome}! 💛 Aqui é da {clinica}. Já está chegando a hora da manutenção de {procedimento} para manter o resultado lindo. Quer garantir seu horário? É só escolher aqui: {link}',
      aniversario: 'Feliz aniversário, {nome}! 🎉💛 Toda a equipe da {clinica} deseja um novo ciclo cheio de saúde, beleza e autoestima. {presente}Quando quiser se cuidar, é só agendar: {link}',
      inativa: 'Oi, {nome}! Sentimos sua falta aqui na {clinica} 💛 Já faz {dias} dias desde o seu último cuidado ({procedimento}). Que tal reservar um momento só seu? Veja os horários: {link}'
    },
    campaigns: []
  };
  const CRM_TYPES = {
    manutencao: { label: 'Manutenção / retorno', icon: 'repeat' },
    aniversario: { label: 'Aniversários', icon: 'cake' },
    inativa: { label: 'Clientes inativas', icon: 'user-round-x' },
    campanha: { label: 'Campanhas', icon: 'megaphone' }
  };
  const AUDIENCES = {
    todas: 'Todas as clientes',
    comHistorico: 'Já foram atendidas',
    inativas: 'Inativas',
    nuncaAgendaram: 'Nunca agendaram',
    procedimento: 'Fizeram um procedimento específico',
    aniversarioMes: 'Aniversariantes do mês'
  };
  const crmCfg = () => {
    const c = (state.settings && state.settings.crm) || {};
    return Object.assign({}, CRM_DEFAULTS, c, { templates: Object.assign({}, CRM_DEFAULTS.templates, c.templates || {}), campaigns: c.campaigns || [] });
  };
  const daysBetween = (a, b) => Math.round((parseISODate(b) - parseISODate(a)) / 86400000);
  const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
  const sentLog = (c, type, ref) => (c.log || []).find((l) => l.type === type && (ref === undefined || l.ref === ref));

  function fillTemplate(tpl, vars) {
    return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m)).replace(/[ \t]{2,}/g, ' ').trim();
  }
  function crmLink(serviceId) {
    const base = bookingLink().url;
    return serviceId ? `${base}?servico=${encodeURIComponent(serviceId)}` : base;
  }

  /** Junta clientes cadastradas + quem só aparece na agenda, com o histórico de cada uma */
  function buildCrmPeople(clients, appts) {
    const byKey = new Map();
    clients.forEach((c) => byKey.set(phoneKey(c.phone), { client: c, appts: [] }));
    appts.forEach((a) => {
      const k = phoneKey(a.phone);
      if (!k) return;
      if (!byKey.has(k)) byKey.set(k, { client: { id: '', name: a.clientName, phone: normalizePhone(a.phone), log: [], source: 'agenda' }, appts: [] });
      byKey.get(k).appts.push(a);
    });
    return Array.from(byKey.values()).filter((p) => p.client.phone);
  }

  function computeCrm(clients, appts, services) {
    const cfg = crmCfg();
    const today = todayISO();
    const year = today.slice(0, 4);
    const svcById = new Map(services.map((s) => [s.id, s]));
    const people = buildCrmPeople(clients, appts);
    const out = { manutencao: [], aniversario: [], inativa: [], people };

    people.forEach((p) => {
      const c = p.client;
      const active = p.appts.filter((a) => a.status !== 'cancelado');
      const done = active.filter((a) => a.status === 'concluido' || (a.date < today && a.status === 'confirmado'));
      const future = active.filter((a) => a.date >= today && a.status !== 'concluido');

      /* Manutenção: último atendimento de cada procedimento + prazo de retorno */
      const lastBySvc = {};
      done.forEach((a) => { if (!lastBySvc[a.serviceId] || a.date > lastBySvc[a.serviceId].date) lastBySvc[a.serviceId] = a; });
      Object.values(lastBySvc).forEach((a) => {
        const days = returnDaysOf(svcById.get(a.serviceId));
        if (!days) return;
        const due = toISODate(addDays(parseISODate(a.date), days));
        const diff = daysBetween(today, due); /* >0 faltam dias, <0 atrasada */
        if (diff > 7 || diff < -45) return;
        if (future.some((f) => f.serviceId === a.serviceId)) return;
        if (sentLog(c, 'manutencao', a.id)) return;
        out.manutencao.push({
          person: p, ref: a.id, sort: diff,
          context: `${a.serviceName} em ${fmtDate(a.date)} · retorno ${diff > 0 ? `em ${diff} dia${diff === 1 ? '' : 's'}` : diff === 0 ? 'hoje' : `atrasado ${-diff} dia${diff === -1 ? '' : 's'}`}`,
          tag: diff <= 0 ? ['Na hora', 'warning'] : ['Esta semana', 'info'],
          vars: { procedimento: a.serviceName, data: fmtDate(a.date), link: crmLink(a.serviceId) }
        });
      });

      /* Aniversário: próximos 7 dias */
      if (c.birthDate) {
        const md = String(c.birthDate).slice(-5);
        if (/^\d{2}-\d{2}$/.test(md)) {
          let next = `${year}-${md}`;
          if (md === '02-29' && !isValidISODate(next)) next = `${year}-02-28`;
          if (next < today) next = `${Number(year) + 1}-${md === '02-29' ? '02-28' : md}`;
          const diff = daysBetween(today, next);
          if (diff <= 7 && !sentLog(c, 'aniversario', next.slice(0, 4))) {
            const coupon = cfg.birthdayCoupon;
            out.aniversario.push({
              person: p, ref: next.slice(0, 4), sort: diff,
              context: diff === 0 ? 'Faz aniversário hoje 🎂' : `Aniversário em ${fmtDate(next).slice(0, 5)} (${diff} dia${diff === 1 ? '' : 's'})`,
              tag: diff === 0 ? ['Hoje', 'success'] : ['Em breve', 'info'],
              vars: { presente: coupon ? `Seu presente: use o cupom ${coupon} no próximo agendamento 🎁 ` : '', cupom: coupon, link: crmLink() }
            });
          }
        }
      }

      /* Inativa: sem atendimento há X dias e sem horário futuro */
      if (done.length && !future.length) {
        const last = done.reduce((m, a) => (a.date > m.date ? a : m), done[0]);
        const since = daysBetween(last.date, today);
        const recent = (c.log || []).some((l) => l.type === 'inativa' && daysBetween(String(l.at).slice(0, 10), today) < 45);
        if (since >= cfg.inactiveDays && !recent) {
          out.inativa.push({
            person: p, ref: last.id, sort: -since,
            context: `Último atendimento: ${last.serviceName} em ${fmtDate(last.date)} · ${since} dias`,
            tag: since >= cfg.inactiveDays * 2 ? ['Há muito tempo', 'danger'] : ['Inativa', 'warning'],
            vars: { procedimento: last.serviceName, dias: String(since), data: fmtDate(last.date), link: crmLink(last.serviceId) }
          });
        }
      }
    });
    Object.keys(CRM_TYPES).forEach((k) => out[k] && out[k].sort((a, b) => a.sort - b.sort));
    return out;
  }

  function campaignAudience(camp, people) {
    const today = todayISO();
    const cfg = crmCfg();
    const month = today.slice(5, 7);
    return people.filter((p) => {
      const c = p.client;
      if (c.optOut) return false;
      const active = p.appts.filter((a) => a.status !== 'cancelado');
      const done = active.filter((a) => a.status === 'concluido' || (a.date < today && a.status === 'confirmado'));
      const future = active.some((a) => a.date >= today && a.status !== 'concluido');
      switch (camp.audience) {
        case 'comHistorico': return done.length > 0;
        case 'nuncaAgendaram': return active.length === 0;
        case 'inativas': {
          if (!done.length || future) return false;
          const last = done.reduce((m, a) => (a.date > m ? a.date : m), '');
          return daysBetween(last, today) >= cfg.inactiveDays;
        }
        case 'procedimento': return done.some((a) => a.serviceId === camp.serviceId);
        case 'aniversarioMes': return c.birthDate && String(c.birthDate).slice(-5, -3) === month;
        default: return true;
      }
    });
  }

  /** Registra o envio na ficha da cliente (cria a ficha se ela só existia na agenda) */
  async function logCrmSend(person, type, ref) {
    let c = person.client;
    if (!c.id) {
      c = await Api.clients.upsert({ name: c.name, phone: c.phone, source: 'agenda' });
      person.client = c;
    }
    const log = (c.log || []).concat({ type, ref, at: new Date().toISOString() }).slice(-100);
    c.log = log;
    await Api.update('clients', c.id, { log });
  }

  function crmItemHtml(item, type, text) {
    const c = item.person.client;
    return `
      <li class="crm-item" data-key="${esc(type + '|' + phoneKey(c.phone) + '|' + item.ref)}">
        <div class="crm-item__who">
          <strong>${esc(c.name)}</strong>
          <span class="muted">${esc(formatPhone(c.phone))}</span>
          ${item.tag ? `<span class="badge badge--${item.tag[1]}">${esc(item.tag[0])}</span>` : ''}
        </div>
        <p class="crm-item__ctx">${esc(item.context)}</p>
        <details class="crm-item__msg"><summary>Ver mensagem</summary><p>${esc(text)}</p></details>
        <div class="crm-item__actions">
          <a class="btn btn--gold btn--sm" href="${esc(waLink('55' + c.phone, text))}" target="_blank" rel="noopener" data-crm-send><i data-lucide="send"></i> Enviar no WhatsApp</a>
          <button type="button" class="btn btn--ghost btn--sm" data-crm-skip><i data-lucide="eye-off"></i> Pular</button>
        </div>
      </li>`;
  }

  async function updateCrmBadge() {
    try {
      const [clients, appts, services] = await Promise.all([Api.list('clients'), Api.list('appointments'), Api.list('services')]);
      const r = computeCrm(clients, appts, services);
      const n = r.manutencao.length + r.aniversario.filter((x) => x.sort === 0).length + r.inativa.length;
      const b = $('#crmBadge');
      if (b) { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n; }
    } catch (e) { /* ignora */ }
  }

  async function renderCrmAdmin() {
    const [clients, appts, services] = await Promise.all([Api.list('clients'), Api.list('appointments'), Api.list('services')]);
    const cfg = crmCfg();
    const r = computeCrm(clients, appts, services);
    const tab = admin.crmTab || 'manutencao';
    const clinic = state.settings.clinicName;
    const today = todayISO();
    const sentToday = r.people.reduce((n, p) => n + (p.client.log || []).filter((l) => String(l.at).slice(0, 10) === today && !l.skipped).length, 0);
    const items = {};
    ['manutencao', 'aniversario', 'inativa'].forEach((t) => {
      items[t] = r[t].map((it) => ({ it, text: fillTemplate(cfg.templates[t], Object.assign({ nome: firstName(it.person.client.name), clinica: clinic, link: crmLink() }, it.vars)) }));
    });

    const tabs = [['manutencao', r.manutencao.length], ['aniversario', r.aniversario.length], ['inativa', r.inativa.length], ['campanha', cfg.campaigns.length], ['config', '']];
    const panel = $('#panel-crm');
    panel.innerHTML = `
      <div class="stats stats--fin">
        ${statCard('repeat', r.manutencao.length, 'Manutenções para lembrar')}
        ${statCard('cake', r.aniversario.length, 'Aniversários nos próximos 7 dias')}
        ${statCard('user-round-x', r.inativa.length, `Inativas há ${cfg.inactiveDays}+ dias`)}
        ${statCard('send', sentToday, 'Mensagens enviadas hoje')}
      </div>
      <div class="crm-tabs seg" id="crmTabs" role="tablist">
        ${tabs.map(([k, n]) => `<button type="button" data-crm-tab="${k}" class="${tab === k ? 'is-active' : ''}" role="tab" aria-selected="${tab === k}">${k === 'config' ? 'Mensagens e ajustes' : esc(CRM_TYPES[k].label)}${n !== '' ? ` <span class="crm-count">${n}</span>` : ''}</button>`).join('')}
      </div>
      <div id="crmBody"></div>`;

    const body = $('#crmBody');
    const listCard = (t, intro, empty) => `
      <div class="card">
        <div class="card__head"><div><h2 class="card__title"><i data-lucide="${CRM_TYPES[t].icon}"></i> ${esc(CRM_TYPES[t].label)}</h2><p class="card__subtitle muted">${intro}</p></div>
          ${items[t].length > 1 ? `<button type="button" class="btn btn--outline btn--sm" data-crm-next="${t}"><i data-lucide="fast-forward"></i> Enviar a próxima</button>` : ''}</div>
        ${items[t].length ? `<ul class="crm-list">${items[t].map(({ it, text }) => crmItemHtml(it, t, text)).join('')}</ul>` : `<div class="empty-state"><i data-lucide="check-circle-2"></i><p>${empty}</p></div>`}
      </div>`;

    if (tab === 'manutencao') {
      body.innerHTML = listCard('manutencao', 'Clientes cujo retorno vence nos próximos 7 dias ou já venceu (até 45 dias). O prazo de cada procedimento é ajustado em <strong>Serviços &amp; Preços</strong>. Quem já tem horário marcado não aparece.', 'Nenhuma manutenção para lembrar agora. 🎉');
    } else if (tab === 'aniversario') {
      body.innerHTML = listCard('aniversario', `Aniversariantes dos próximos 7 dias. Cadastre a data de nascimento na ficha da cliente (aba Clientes) ou importe dos contatos.${cfg.birthdayCoupon ? ` Presente configurado: cupom <strong>${esc(cfg.birthdayCoupon)}</strong>.` : ''}`, 'Nenhum aniversário nos próximos 7 dias.');
    } else if (tab === 'inativa') {
      body.innerHTML = listCard('inativa', `Clientes sem atendimento há ${cfg.inactiveDays} dias ou mais e sem horário marcado. Depois de contatada, a cliente só volta para a lista em 45 dias.`, 'Nenhuma cliente inativa. Ótimo sinal!');
    } else if (tab === 'campanha') {
      body.innerHTML = renderCampaigns(cfg, r.people);
    } else {
      body.innerHTML = renderCrmConfig(cfg);
    }
    refreshIcons();
    updateCrmBadge();

    $('#crmTabs').onclick = (e) => { const b = e.target.closest('[data-crm-tab]'); if (b) { admin.crmTab = b.dataset.crmTab; renderCrmAdmin(); } };

    /* Envio / pular */
    const findItem = (li) => {
      const [t, key, ref] = li.dataset.key.split('|');
      if (t === 'campanha') return { t, ref, person: r.people.find((p) => phoneKey(p.client.phone) === key) };
      const found = r[t].find((x) => phoneKey(x.person.client.phone) === key && String(x.ref) === ref);
      return found && { t, ref: found.ref, person: found.person };
    };
    panel.onclick = async (e) => {
      const send = e.target.closest('[data-crm-send]');
      const skip = e.target.closest('[data-crm-skip]');
      const next = e.target.closest('[data-crm-next]');
      if (next) { const first = $('.crm-list [data-crm-send]', body); if (first) first.click(); return; }
      if (send || skip) {
        const li = (send || skip).closest('.crm-item');
        const it = findItem(li);
        if (!it || !it.person) return;
        if (skip) e.preventDefault();
        li.classList.add('is-done');
        try {
          await logCrmSend(it.person, it.t, it.ref);
          if (skip) { const c = it.person.client; c.log[c.log.length - 1].skipped = true; await Api.update('clients', c.id, { log: c.log }); }
          toast(send ? `Mensagem aberta no WhatsApp para ${firstName(it.person.client.name)}. Marcada como enviada.` : 'Removida da lista.');
          setTimeout(renderCrmAdmin, 350);
        } catch (err) { li.classList.remove('is-done'); toast(errorMessage(err), 'error'); }
        return;
      }
      if (tab === 'campanha') onCampaignClick(e, cfg, r.people);
      if (tab === 'config') onCrmConfigClick(e, cfg);
    };
    if (tab === 'config') bindCrmConfig(cfg);
  }

  /* ----- Campanhas ----- */
  function renderCampaigns(cfg, people) {
    const camps = cfg.campaigns.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const open = camps.find((c) => c.id === admin.crmCampaign);
    if (open) {
      const audience = campaignAudience(open, people);
      const pending = audience.filter((p) => !sentLog(p.client, 'campanha', open.id));
      const sent = audience.length - pending.length;
      const clinic = state.settings.clinicName;
      return `
        <div class="card">
          <div class="card__head">
            <div><button type="button" class="link-btn" data-camp-back>&larr; Campanhas</button>
              <h2 class="card__title"><i data-lucide="megaphone"></i> ${esc(open.name)}</h2>
              <p class="card__subtitle muted">Público: ${esc(AUDIENCES[open.audience] || '')}${open.audience === 'procedimento' ? ` (${esc((state.services.find((s) => s.id === open.serviceId) || {}).name || '')})` : ''} · ${audience.length} cliente(s) · sem quem pediu para não receber</p></div>
            <div class="cl-head-actions">
              ${pending.length ? `<button type="button" class="btn btn--gold btn--sm" data-crm-next="campanha"><i data-lucide="fast-forward"></i> Enviar a próxima</button>` : ''}
              <button type="button" class="btn btn--ghost btn--sm" data-camp-edit="${esc(open.id)}"><i data-lucide="pencil"></i> Editar</button>
            </div>
          </div>
          <div class="crm-progress"><span style="width:${audience.length ? Math.round((sent / audience.length) * 100) : 0}%"></span></div>
          <p class="hint">${sent} de ${audience.length} enviadas. Para evitar bloqueio do WhatsApp, envie no máximo 30 a 50 por dia e só para quem conhece a clínica.</p>
          ${pending.length ? `<ul class="crm-list">${pending.slice(0, 200).map((p) => crmItemHtml(
            { person: p, ref: open.id, context: p.appts.length ? `${p.appts.filter((a) => a.status !== 'cancelado').length} atendimento(s)` : 'Ainda não agendou' },
            'campanha',
            fillTemplate(open.message, { nome: firstName(p.client.name), clinica: clinic, cupom: open.coupon || '', link: crmLink(open.serviceId && open.audience !== 'procedimento' ? open.serviceId : '') })
          )).join('')}</ul>` : '<div class="empty-state"><i data-lucide="party-popper"></i><p>Campanha concluída: todas as clientes do público já receberam.</p></div>'}
        </div>`;
    }
    return `
      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="megaphone"></i> Campanhas promocionais</h2><p class="card__subtitle muted">Escolha o público, escreva a mensagem (pode usar um cupom) e envie uma a uma pelo WhatsApp. O sistema lembra quem já recebeu.</p></div>
          <button type="button" class="btn btn--gold btn--sm" data-camp-new><i data-lucide="plus"></i> Nova campanha</button>
        </div>
        ${camps.length ? `<ul class="crm-camps">${camps.map((c) => {
          const aud = campaignAudience(c, people);
          const sent = aud.filter((p) => sentLog(p.client, 'campanha', c.id)).length;
          return `<li>
            <button type="button" class="crm-camp" data-camp-open="${esc(c.id)}">
              <strong>${esc(c.name)}</strong>
              <span class="muted">${esc(AUDIENCES[c.audience] || '')}${c.coupon ? ` · cupom ${esc(c.coupon)}` : ''} · criada em ${fmtDate((c.createdAt || '').slice(0, 10))}</span>
              <span class="crm-progress"><span style="width:${aud.length ? Math.round((sent / aud.length) * 100) : 0}%"></span></span>
              <small>${sent} de ${aud.length} enviadas</small>
            </button>
            <button type="button" class="icon-action icon-action--danger" data-camp-del="${esc(c.id)}" aria-label="Excluir campanha"><i data-lucide="trash-2"></i></button>
          </li>`;
        }).join('')}</ul>` : '<div class="empty-state"><i data-lucide="megaphone"></i><p>Nenhuma campanha ainda. Exemplos: "Semana da Limpeza de Pele", "Dia das Mães", "Volta às aulas".</p></div>'}
      </div>`;
  }

  async function saveCrm(patch) {
    const crm = Object.assign({}, crmCfg(), patch);
    const saved = await Api.settings.update({ crm });
    state.settings = saved;
    return crm;
  }

  async function onCampaignClick(e, cfg) {
    const openBtn = e.target.closest('[data-camp-open]');
    const back = e.target.closest('[data-camp-back]');
    const del = e.target.closest('[data-camp-del]');
    const edit = e.target.closest('[data-camp-edit]');
    if (e.target.closest('[data-camp-new]')) return openCampaignForm(null);
    if (openBtn) { admin.crmCampaign = openBtn.dataset.campOpen; return renderCrmAdmin(); }
    if (back) { admin.crmCampaign = ''; return renderCrmAdmin(); }
    if (edit) return openCampaignForm(cfg.campaigns.find((c) => c.id === edit.dataset.campEdit));
    if (del) {
      const c = cfg.campaigns.find((x) => x.id === del.dataset.campDel);
      if (!(await confirmDialog({ title: 'Excluir campanha?', message: `"${c.name}" será removida.`, confirmText: 'Excluir' }))) return;
      try { await saveCrm({ campaigns: cfg.campaigns.filter((x) => x.id !== c.id) }); toast('Campanha excluída.'); renderCrmAdmin(); }
      catch (err) { toast(errorMessage(err), 'error'); }
    }
  }

  async function openCampaignForm(camp) {
    const coupons = await Api.list('coupons');
    const v = camp || { name: '', audience: 'comHistorico', serviceId: '', coupon: '', message: 'Oi, {nome}! 💛 Novidade na {clinica}: ... Use o cupom {cupom} e garanta seu horário: {link}\n\n(Se não quiser receber nossas novidades, é só responder SAIR.)' };
    openFormModal({
      title: camp ? 'Editar campanha' : 'Nova campanha',
      submitText: camp ? 'Salvar' : 'Criar campanha',
      body: `
        <div class="form-grid">
          <div class="field field--full"><label for="cpName">Nome da campanha</label><input id="cpName" name="name" maxlength="60" value="${esc(v.name)}" placeholder="Ex.: Semana da Limpeza de Pele" /></div>
          <div class="field"><label for="cpAud">Público</label><select id="cpAud" name="audience">${Object.entries(AUDIENCES).map(([k, l]) => `<option value="${k}" ${v.audience === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field" id="cpSvcWrap"><label for="cpSvc">Procedimento</label><select id="cpSvc" name="serviceId"><option value="">${v.audience === 'procedimento' ? 'Selecione' : 'Nenhum (link geral)'}</option>${state.services.map((s) => `<option value="${esc(s.id)}" ${v.serviceId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="cpCoupon">Cupom (opcional)</label><select id="cpCoupon" name="coupon"><option value="">Sem cupom</option>${coupons.filter((c) => c.active).map((c) => `<option value="${esc(c.code)}" ${v.coupon === c.code ? 'selected' : ''}>${esc(c.code)} · ${c.type === 'percent' ? `${c.value}%` : money(c.value)} OFF</option>`).join('')}</select></div>
          <div class="field field--full"><label for="cpMsg">Mensagem</label><textarea id="cpMsg" name="message" rows="6" maxlength="900">${esc(v.message)}</textarea>
            <small class="hint">Use: {nome} primeiro nome · {clinica} · {cupom} · {link} link de agendamento. Crie cupons na aba Cupons.</small></div>
        </div>`,
      onSubmit: async (form) => {
        const el = form.elements;
        const data = { name: el.name.value.trim(), audience: el.audience.value, serviceId: el.serviceId.value, coupon: el.coupon.value, message: el.message.value.trim() };
        const errors = {};
        if (data.name.length < 3) errors.name = 'Dê um nome para a campanha.';
        if (data.message.length < 10) errors.message = 'Escreva a mensagem.';
        if (data.audience === 'procedimento' && !data.serviceId) errors.serviceId = 'Escolha o procedimento.';
        if (/\{cupom\}/.test(data.message) && !data.coupon) errors.coupon = 'A mensagem usa {cupom}: escolha um cupom.';
        if (!showErrors(form, errors)) return false;
        const cfg = crmCfg();
        const campaigns = camp
          ? cfg.campaigns.map((c) => (c.id === camp.id ? Object.assign({}, c, data) : c))
          : cfg.campaigns.concat(Object.assign({ id: 'cp-' + Date.now().toString(36), createdAt: new Date().toISOString() }, data));
        await saveCrm({ campaigns });
        if (!camp) admin.crmCampaign = campaigns[campaigns.length - 1].id;
        toast(camp ? 'Campanha atualizada.' : 'Campanha criada! Agora é só enviar.');
        renderCrmAdmin();
      }
    });
  }

  /* ----- Mensagens e ajustes ----- */
  function renderCrmConfig(cfg) {
    const tpl = (k, label, help) => `
      <div class="field field--full"><label for="tpl-${k}">${label}</label><textarea id="tpl-${k}" name="${k}" rows="4" maxlength="700">${esc(cfg.templates[k])}</textarea><small class="hint">${help}</small></div>`;
    return `
      <form class="card" id="crmConfigForm" novalidate>
        <div class="card__head"><div><h2 class="card__title"><i data-lucide="message-square-text"></i> Textos das mensagens</h2><p class="card__subtitle muted">As palavras entre chaves são trocadas automaticamente para cada cliente.</p></div></div>
        <div class="form-grid">
          ${tpl('manutencao', 'Lembrete de manutenção / retorno', 'Use: {nome} {procedimento} {data} (último atendimento) {clinica} {link}')}
          ${tpl('aniversario', 'Mensagem de aniversário', 'Use: {nome} {clinica} {presente} (frase do cupom, se configurado) {cupom} {link}')}
          ${tpl('inativa', 'Recuperação de cliente inativa', 'Use: {nome} {procedimento} {dias} (dias sem vir) {data} {clinica} {link}')}
          <div class="field"><label for="crmInactive">Considerar inativa depois de (dias)</label><input id="crmInactive" name="inactiveDays" type="number" min="30" max="730" value="${esc(cfg.inactiveDays)}" /></div>
          <div class="field"><label for="crmBday">Cupom de presente de aniversário</label><input id="crmBday" name="birthdayCoupon" maxlength="20" value="${esc(cfg.birthdayCoupon)}" placeholder="Ex.: NIVER15 (crie na aba Cupons)" style="text-transform:uppercase" /></div>
        </div>
        <div class="modal__actions">
          <button type="button" class="btn btn--ghost" data-crm-reset>Restaurar textos padrão</button>
          <button type="submit" class="btn btn--dark"><i data-lucide="save"></i> Salvar</button>
        </div>
      </form>
      <div class="card">
        <div class="card__head"><div><h2 class="card__title"><i data-lucide="bot"></i> Envio 100% automático</h2></div></div>
        <p>Hoje o sistema encontra sozinho quem deve receber cada mensagem e você envia com um toque. Para o envio acontecer sem nenhum clique, é preciso a <strong>API oficial do WhatsApp Business</strong> (Meta) ou um serviço como Z-API, com custo por mensagem e aprovação dos textos pela Meta. As listas e os textos daqui já servem de base para essa ligação.</p>
      </div>`;
  }
  function bindCrmConfig() {
    $('#crmConfigForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const el = e.currentTarget.elements;
      const days = Number(el.inactiveDays.value);
      const coupon = el.birthdayCoupon.value.trim().toUpperCase();
      const errors = {};
      if (!(days >= 30 && days <= 730)) errors.inactiveDays = 'Entre 30 e 730 dias.';
      if (coupon) {
        const all = await Api.list('coupons');
        if (!all.some((c) => c.code === coupon)) errors.birthdayCoupon = 'Cupom não encontrado. Crie na aba Cupons.';
      }
      if (!showErrors(e.currentTarget, errors)) return;
      try {
        await saveCrm({ inactiveDays: days, birthdayCoupon: coupon, templates: { manutencao: el.manutencao.value.trim(), aniversario: el.aniversario.value.trim(), inativa: el.inativa.value.trim() } });
        toast('Mensagens salvas.');
        renderCrmAdmin();
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
  }
  async function onCrmConfigClick(e) {
    if (!e.target.closest('[data-crm-reset]')) return;
    if (!(await confirmDialog({ title: 'Restaurar textos padrão?', message: 'Os três textos voltam ao modelo original.', confirmText: 'Restaurar' }))) return;
    try { await saveCrm({ templates: Object.assign({}, CRM_DEFAULTS.templates) }); toast('Textos restaurados.'); renderCrmAdmin(); }
    catch (err) { toast(errorMessage(err), 'error'); }
  }

  /* ---------- 8.0b Clientes (contatos + link de agendamento) ---------- */
  const SOURCE_LABELS = { 'agendamento online': 'Agendou pelo link', importado: 'Importado', manual: 'Cadastro manual', admin: 'Agendado pela clínica' };

  /** Link público de agendamento (o que a clínica envia para as clientes) */
  function bookingLink() {
    const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) || location.protocol === 'file:';
    const base = local
      ? String((state.settings && state.settings.publicUrl) || 'https://joaovdomingos889-collab.github.io/estetica/')
      : location.origin + location.pathname.replace(/[^/]*$/, '');
    return { url: base.replace(/\/?$/, '/') + 'agendar.html', local };
  }

  /* ----- Leitura de contatos exportados do celular (.vcf) ou Google Contatos (.csv) ----- */
  function decodeQP(str) {
    const bytes = [];
    const s = str.replace(/=\r?\n/g, '');
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '=' && /^[0-9A-F]{2}$/i.test(s.substr(i + 1, 2))) { bytes.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; }
      else bytes.push(s.charCodeAt(i) & 0xff);
    }
    try { return new TextDecoder('utf-8').decode(new Uint8Array(bytes)); } catch (e) { return str; }
  }
  /** 1990-05-12 | 19900512 | --0512 | --05-12 | 12/05/1990 → 'AAAA-MM-DD' ou '--MM-DD' */
  function parseBirth(v) {
    const t = String(v || '').trim();
    let m;
    if ((m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
    if ((m = t.match(/^--(\d{2})-?(\d{2})/))) return `--${m[1]}-${m[2]}`;
    if ((m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/))) return m[3] ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : `--${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return '';
  }
  function parseVCF(text) {
    const out = [];
    const unfolded = text.replace(/\r\n/g, '\n').replace(/=\n/g, '=\n').replace(/\n[ \t]/g, '');
    unfolded.split(/BEGIN:VCARD/i).slice(1).forEach((card) => {
      let name = '', n = '', bday = '';
      const phones = [];
      card.split('\n').forEach((line) => {
        const idx = line.indexOf(':');
        if (idx < 0) return;
        const head = line.slice(0, idx), val = line.slice(idx + 1).trim();
        const key = head.split(';')[0].toUpperCase().replace(/^ITEM\d+\./, '');
        const value = /ENCODING=QUOTED-PRINTABLE/i.test(head) ? decodeQP(val) : val.replace(/\\,/g, ',').replace(/\\;/g, ';');
        if (key === 'FN') name = value;
        else if (key === 'N') n = value.split(';').slice(0, 3).reverse().filter(Boolean).join(' ').trim();
        else if (key === 'TEL') phones.push({ v: value, mobile: /CELL|MOBILE|CEL/i.test(head) });
        else if (key === 'BDAY') bday = parseBirth(value);
      });
      const ph = phones.find((p) => p.mobile && normalizePhone(p.v)) || phones.find((p) => normalizePhone(p.v));
      out.push({ name: name || n, phone: ph ? ph.v : '', birthDate: bday });
    });
    return out;
  }
  function parseCSVRows(text) {
    const rows = []; let row = [], cell = '', q = false;
    const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }
  function parseCSV(text) {
    const rows = parseCSVRows(text.replace(/^﻿/, ''));
    if (rows.length < 2) return [];
    const h = rows[0].map((x) => x.trim().toLowerCase());
    const find = (re) => h.findIndex((x) => re.test(x));
    const iName = find(/^(name|nome|nome completo|display name)$/);
    const iFirst = find(/^(first name|given name|primeiro nome|nome)$/);
    const iMiddle = find(/^(middle name|additional name|nome do meio)$/);
    const iLast = find(/^(last name|family name|sobrenome)$/);
    const iBirth = find(/^(birthday|aniversario|aniversário|data de nascimento|nascimento)$/);
    const phoneCols = h.map((x, i) => (/(phone|telefone|celular|whatsapp|fone).*(value|valor)?$/.test(x) && !/(type|tipo|label)/.test(x) ? i : -1)).filter((i) => i >= 0);
    if (!phoneCols.length) return [];
    return rows.slice(1).map((r) => {
      const name = (iName >= 0 && r[iName]) ? r[iName] : [iFirst, iMiddle, iLast].filter((i) => i >= 0).map((i) => r[i] || '').join(' ');
      const phone = phoneCols.map((i) => r[i] || '').flatMap((v) => v.split(':::')).find((v) => normalizePhone(v)) || '';
      return { name: name.trim(), phone, birthDate: iBirth >= 0 ? parseBirth(r[iBirth]) : '' };
    });
  }

  async function renderClientsAdmin() {
    const [clients, appts] = await Promise.all([Api.list('clients'), Api.list('appointments')]);
    const today = todayISO();
    const byKey = {};
    appts.forEach((a) => { const k = phoneKey(a.phone); (byKey[k] = byKey[k] || []).push(a); });
    const info = (c) => {
      const list = (byKey[phoneKey(c.phone)] || []).filter((a) => a.status !== 'cancelado');
      const past = list.filter((a) => a.date < today || a.status === 'concluido').sort((a, b) => b.date.localeCompare(a.date));
      const next = list.filter((a) => a.date >= today && a.status !== 'concluido').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      return { count: list.length, last: past[0], next: next[0] };
    };
    const q = (admin.clientQuery || '').toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const filtered = clients
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (qDigits && c.phone.includes(qDigits)))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const link = bookingLink();
    const shareMsg = `Olá! Agende seu horário na ${state.settings.clinicName} por aqui: ${link.url}`;
    const fromLink = clients.filter((c) => c.source === 'agendamento online').length;

    const panel = $('#panel-clients');
    panel.innerHTML = `
      <div class="card cl-link">
        <div class="cl-link__text">
          <h2 class="card__title"><i data-lucide="link"></i> Link de agendamento para suas clientes</h2>
          <p class="card__subtitle muted">Envie este link pelo WhatsApp, Instagram ou status. A cliente escolhe o procedimento, o dia e o horário e informa nome e telefone. O horário escolhido some para as outras pessoas, e ela entra automaticamente na sua lista de clientes.</p>
          <div class="cl-link__box"><input type="text" id="bookLink" value="${esc(link.url)}" readonly aria-label="Link de agendamento" /></div>
          ${link.local ? '<p class="hint"><i data-lucide="info"></i> Este é o endereço que o site terá depois de publicado no GitHub Pages. No seu computador, teste em <a href="agendar.html" target="_blank">agendar.html</a>.</p>' : ''}
        </div>
        <div class="cl-link__actions">
          <button type="button" class="btn btn--dark btn--sm" id="copyLink"><i data-lucide="copy"></i> Copiar link</button>
          <a class="btn btn--gold btn--sm" href="https://wa.me/?text=${encodeURIComponent(shareMsg)}" target="_blank" rel="noopener"><i data-lucide="message-circle"></i> Enviar pelo WhatsApp</a>
          <a class="btn btn--ghost btn--sm" href="agendar.html" target="_blank"><i data-lucide="external-link"></i> Abrir página</a>
        </div>
      </div>

      <div class="stats stats--fin">
        ${statCard('users', clients.length, 'Clientes cadastradas')}
        ${statCard('link', fromLink, 'Chegaram pelo link de agendamento')}
        ${statCard('calendar-clock', clients.filter((c) => info(c).next).length, 'Com horário marcado')}
        ${statCard('user-x', clients.filter((c) => !info(c).count).length, 'Nunca agendaram')}
      </div>

      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="contact"></i> Clientes (${clients.length})</h2><p class="card__subtitle muted">Quem agenda pelo link é salvo aqui automaticamente, sem duplicar o mesmo telefone.</p></div>
          <div class="cl-head-actions">
            <button type="button" class="btn btn--gold btn--sm" id="importClients"><i data-lucide="upload"></i> Importar contatos</button>
            <button type="button" class="btn btn--outline btn--sm" id="newClient"><i data-lucide="user-plus"></i> Nova cliente</button>
            <button type="button" class="btn btn--ghost btn--sm" id="exportClients" ${clients.length ? '' : 'disabled'}><i data-lucide="download"></i> Exportar CSV</button>
          </div>
        </div>
        <div class="toolbar"><div class="field"><label for="clSearch">Buscar</label><input type="search" id="clSearch" placeholder="Nome ou telefone" value="${esc(admin.clientQuery || '')}" /></div></div>
        <div class="table-wrap">
          <table class="table table--responsive">
            <thead><tr><th>Cliente</th><th>WhatsApp</th><th>Origem</th><th>Atendimentos</th><th>Próximo horário</th><th></th></tr></thead>
            <tbody>
              ${filtered.length ? filtered.slice(0, 500).map((c) => {
                const i = info(c);
                return `<tr>
                  <td data-label="Cliente"><strong>${esc(c.name)}</strong>${c.notes ? `<br><small class="muted">${esc(c.notes)}</small>` : ''}</td>
                  <td data-label="WhatsApp"><a class="cl-wa" href="${esc(waLink('55' + c.phone, `Olá, ${c.name.split(' ')[0]}! Aqui é da ${state.settings.clinicName}. 😊`))}" target="_blank" rel="noopener"><i data-lucide="message-circle"></i> ${esc(formatPhone(c.phone))}</a></td>
                  <td data-label="Origem"><span class="badge badge--${c.source === 'agendamento online' ? 'success' : c.source === 'importado' ? 'info' : 'neutral'}">${esc(SOURCE_LABELS[c.source] || c.source)}</span></td>
                  <td data-label="Atendimentos">${i.count}${i.last ? `<br><small class="muted">último: ${fmtDate(i.last.date)}</small>` : ''}</td>
                  <td data-label="Próximo horário">${i.next ? `<a href="#" data-goto-agenda="${esc(i.next.date)}">${fmtDate(i.next.date)} às ${esc(i.next.time)}</a><br><small class="muted">${esc(i.next.serviceName)}</small>` : '<span class="muted">—</span>'}</td>
                  <td data-label=""><div class="actions">
                    <button type="button" class="icon-action" data-agenda-new="${esc(c.id)}" title="Agendar para esta cliente" aria-label="Agendar para ${esc(c.name)}"><i data-lucide="calendar-plus"></i></button>
                    <button type="button" class="icon-action" data-edit-client="${esc(c.id)}" aria-label="Editar ${esc(c.name)}"><i data-lucide="pencil"></i></button>
                    <button type="button" class="icon-action icon-action--danger" data-del-client="${esc(c.id)}" aria-label="Excluir ${esc(c.name)}"><i data-lucide="trash-2"></i></button>
                  </div></td>
                </tr>`;
              }).join('') : `<tr><td colspan="6" data-label=""><div class="empty-state" style="width:100%">${clients.length ? 'Nenhuma cliente encontrada.' : 'Nenhuma cliente ainda. Importe seus contatos ou envie o link de agendamento.'}</div></td></tr>`}
            </tbody>
          </table>
        </div>
        ${filtered.length > 500 ? '<p class="hint">Mostrando as 500 primeiras. Use a busca para encontrar as demais.</p>' : ''}
      </div>
      <input type="file" id="clFile" accept=".vcf,.csv,text/vcard,text/csv" hidden />`;
    refreshIcons();

    $('#copyLink').addEventListener('click', async () => {
      const input = $('#bookLink');
      try { await navigator.clipboard.writeText(input.value); } catch (e) { input.select(); document.execCommand('copy'); }
      toast('Link copiado! Cole no WhatsApp para enviar.');
    });
    $('#clSearch').addEventListener('input', debounce((e) => { admin.clientQuery = e.target.value.trim(); renderClientsAdmin().then(() => { const s = $('#clSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); }, 250));
    $('#newClient').addEventListener('click', () => openClientForm(null));
    $('#importClients').addEventListener('click', openImportHelp);
    $('#exportClients').addEventListener('click', () => {
      const rows = [['Nome', 'Telefone', 'E-mail', 'Origem', 'Observações', 'Cadastro']].concat(
        clients.map((c) => [c.name, c.phone, c.email || '', SOURCE_LABELS[c.source] || c.source, c.notes || '', (c.createdAt || '').slice(0, 10)]));
      const csv = '﻿' + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `clientes-${todayISO()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $('#clFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const text = await file.text();
      const list = /\.vcf$/i.test(file.name) || /BEGIN:VCARD/i.test(text) ? parseVCF(text) : parseCSV(text);
      const valid = list.filter((c) => normalizePhone(c.phone));
      if (!valid.length) { toast('Nenhum contato com telefone válido foi encontrado neste arquivo.', 'error'); return; }
      const ok = await confirmDialog({
        title: `Importar ${valid.length} contato(s)?`,
        message: `Encontramos ${list.length} contato(s), ${valid.length} com telefone válido. Telefones que já estão na lista não serão duplicados.`,
        confirmText: 'Importar'
      });
      if (!ok) return;
      try {
        const r = await Api.clients.importMany(valid, 'importado');
        toast(`${r.added} cliente(s) adicionada(s)${r.updated ? `, ${r.updated} atualizada(s)` : ''}${r.same ? `, ${r.same} já existia(m)` : ''}.`);
        renderClientsAdmin();
      } catch (err) { toast(errorMessage(err), 'error'); }
    });

    panel.onclick = async (e) => {
      const goAg = e.target.closest('[data-goto-agenda]');
      const newAg = e.target.closest('[data-agenda-new]');
      if (goAg) { e.preventDefault(); admin.agendaOpts = { date: goAg.dataset.gotoAgenda }; switchPanel('agenda'); return; }
      if (newAg) { admin.agendaOpts = { newForClientId: newAg.dataset.agendaNew }; switchPanel('agenda'); return; }
      const edit = e.target.closest('[data-edit-client]');
      const del = e.target.closest('[data-del-client]');
      if (edit) openClientForm(clients.find((c) => c.id === edit.dataset.editClient));
      if (del) {
        const c = clients.find((x) => x.id === del.dataset.delClient);
        const ok = await confirmDialog({ title: 'Excluir cliente?', message: `${c.name} será removida da lista. Os agendamentos dela continuam na agenda.`, confirmText: 'Excluir' });
        if (!ok) return;
        try { await Api.remove('clients', c.id); toast('Cliente excluída.'); renderClientsAdmin(); }
        catch (err) { toast(errorMessage(err), 'error'); }
      }
    };
  }

  function openImportHelp() {
    openFormModal({
      title: 'Importar contatos do celular',
      submitText: 'Escolher arquivo',
      body: `
        <p>O WhatsApp não permite que sites leiam seus contatos diretamente. Mas os contatos do WhatsApp são os mesmos da agenda do celular, então dá para trazer todos de uma vez exportando um arquivo:</p>
        <div class="cl-steps">
          <div><h3><i data-lucide="smartphone"></i> Android</h3><ol><li>Abra o app <strong>Contatos</strong>.</li><li>Menu ou Configurações &rarr; <strong>Exportar</strong> (ou "Importar/exportar").</li><li>Salve o arquivo <strong>.vcf</strong> e envie para este computador (ou abra este painel no celular).</li></ol></div>
          <div><h3><i data-lucide="apple"></i> iPhone</h3><ol><li>No computador, entre em <strong>icloud.com/contacts</strong>.</li><li>Selecione todos (Ctrl+A) &rarr; engrenagem &rarr; <strong>Exportar vCard</strong>.</li><li>Use o arquivo <strong>.vcf</strong> baixado.</li></ol></div>
          <div><h3><i data-lucide="contact"></i> Google Contatos</h3><ol><li>Entre em <strong>contacts.google.com</strong>.</li><li>Clique em <strong>Exportar</strong> &rarr; "Google CSV" ou "vCard".</li><li>Use o arquivo baixado.</li></ol></div>
        </div>
        <p class="hint">São aceitos arquivos <strong>.vcf</strong> (vCard) e <strong>.csv</strong> (com colunas de nome e telefone). Só entram contatos com telefone brasileiro válido, e números repetidos não são duplicados.</p>`,
      onOpen: () => refreshIcons(),
      onSubmit: async () => { $('#clFile').click(); }
    });
  }

  function openClientForm(c) {
    const v = c || { name: '', phone: '', email: '', notes: '' };
    openFormModal({
      title: c ? 'Editar cliente' : 'Nova cliente',
      body: `
        <div class="form-grid">
          <div class="field field--full"><label for="clName">Nome</label><input id="clName" name="name" maxlength="80" value="${esc(v.name)}" /></div>
          <div class="field"><label for="clPhone">WhatsApp (DDD + número)</label><input id="clPhone" name="phone" inputmode="tel" maxlength="16" value="${esc(v.phone ? formatPhone(v.phone) : '')}" placeholder="(11) 98765-4321" /></div>
          <div class="field"><label for="clEmail">E-mail (opcional)</label><input id="clEmail" name="email" type="email" maxlength="80" value="${esc(v.email || '')}" /></div>
          <div class="field"><label for="clBirth">Data de nascimento (opcional)</label><input id="clBirth" name="birthDate" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(v.birthDate || '') ? v.birthDate : '')}" />${v.birthDate && !/^\d{4}/.test(v.birthDate) ? `<small class="hint">Aniversário importado: ${esc(String(v.birthDate).slice(-2))}/${esc(String(v.birthDate).slice(-5, -3))}</small>` : ''}</div>
          <div class="field" style="justify-content:flex-end">${switchHtml('optOut', !!v.optOut, 'Não quer receber promoções')}</div>
          <div class="field field--full"><label for="clNotes">Observações (interno)</label><input id="clNotes" name="notes" maxlength="160" value="${esc(v.notes || '')}" placeholder="Ex.: pele sensível, prefere horários de manhã" /></div>
        </div>`,
      onSubmit: async (form) => {
        const el = form.elements;
        const data = { name: el.name.value.trim(), phone: normalizePhone(el.phone.value), email: el.email.value.trim(), notes: el.notes.value.trim(), optOut: el.optOut.checked };
        if (el.birthDate.value) data.birthDate = el.birthDate.value;
        const errors = {};
        if (data.name.length < 2) errors.name = 'Informe o nome.';
        if (!data.phone) errors.phone = 'Telefone inválido. Use DDD + número.';
        if (!showErrors(form, errors)) return false;
        const all = await Api.list('clients');
        const dup = all.find((x) => phoneKey(x.phone) === phoneKey(data.phone) && (!c || x.id !== c.id));
        if (dup) { showErrors(form, { phone: `Este telefone já é da cliente ${dup.name}.` }); return false; }
        if (c) await Api.update('clients', c.id, data);
        else await Api.create('clients', Object.assign({ source: 'manual', createdAt: new Date().toISOString(), lastBooking: '' }, data));
        toast(c ? 'Cliente atualizada.' : 'Cliente cadastrada.');
        renderClientsAdmin();
      }
    });
  }

  /* ---------- 8.0 Financeiro (somatória das agendas + despesas) ---------- */
  const EXPENSE_CATEGORIES = {
    aluguel: 'Aluguel', condominio: 'Condomínio / IPTU', energia: 'Energia', agua: 'Água', internet: 'Internet / Telefone',
    produtos: 'Produtos e insumos', equipamentos: 'Equipamentos', salarios: 'Salários / Comissões', marketing: 'Marketing',
    impostos: 'Impostos e taxas', cursos: 'Cursos e capacitação', manutencao: 'Manutenção / Limpeza', outros: 'Outros'
  };
  const MONTH_NAMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const monthLabel = (ym, long) => {
    const [y, m] = ym.split('-').map(Number);
    return long ? new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : `${MONTH_NAMES[m - 1]}/${String(y).slice(2)}`;
  };
  /** Despesa conta no mês se for do próprio mês, ou se for fixa (mensal) e começou até ele e não terminou antes */
  const expenseInMonth = (e, ym) => e.recurring
    ? e.date.slice(0, 7) <= ym && (!e.endMonth || e.endMonth >= ym)
    : e.date.slice(0, 7) === ym;
  const sum = (arr, fn) => arr.reduce((s, x) => s + (Number(fn(x)) || 0), 0);

  function financeMonth(appts, expenses, ym) {
    const inMonth = appts.filter((a) => a.date.startsWith(ym));
    const done = inMonth.filter((a) => a.status === 'concluido');
    const open = inMonth.filter((a) => a.status === 'pendente' || a.status === 'confirmado');
    const exp = expenses.filter((e) => expenseInMonth(e, ym));
    const revenue = sum(done, (a) => a.finalPrice);
    const costs = sum(exp, (e) => e.amount);
    return {
      ym, done, open, exp, revenue, costs,
      forecast: sum(open, (a) => a.finalPrice),
      discounts: sum(done, (a) => a.discount),
      canceled: inMonth.filter((a) => a.status === 'cancelado').length,
      profit: revenue - costs,
      ticket: done.length ? revenue / done.length : 0
    };
  }

  async function renderFinanceAdmin() {
    const [appts, expenses] = await Promise.all([Api.list('appointments'), Api.list('expenses')]);
    if (!admin.financeMonth) admin.financeMonth = todayISO().slice(0, 7);
    const ym = admin.financeMonth;
    const cur = financeMonth(appts, expenses, ym);
    const months = Array.from({ length: 6 }, (_, i) => financeMonth(appts, expenses, shiftMonth(ym, i - 5)));
    const year = ym.slice(0, 4);
    const yearMonths = Array.from({ length: 12 }, (_, i) => financeMonth(appts, expenses, `${year}-${String(i + 1).padStart(2, '0')}`));
    const yRevenue = sum(yearMonths, (m) => m.revenue), yCosts = sum(yearMonths, (m) => m.costs);

    /* Receita por procedimento (realizado no mês) */
    const byService = {};
    cur.done.forEach((a) => {
      const k = a.serviceName || 'Outro';
      byService[k] = byService[k] || { name: k, qty: 0, total: 0 };
      byService[k].qty += 1; byService[k].total += Number(a.finalPrice) || 0;
    });
    const svcRows = Object.values(byService).sort((a, b) => b.total - a.total);
    /* Despesas por categoria */
    const byCat = {};
    cur.exp.forEach((e) => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount || 0); });
    const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);

    const maxBar = Math.max(1, ...months.map((m) => Math.max(m.revenue, m.costs)));
    const pct = (v, t) => (t ? Math.round((v / t) * 100) : 0);
    const margin = cur.revenue ? Math.round((cur.profit / cur.revenue) * 100) : 0;

    const panel = $('#panel-finance');
    panel.innerHTML = `
      <div class="fin-toolbar">
        <div class="fin-month">
          <button type="button" class="icon-btn" id="finPrev" aria-label="Mês anterior"><i data-lucide="chevron-left"></i></button>
          <label class="sr-only" for="finMonth">Mês</label>
          <input type="month" id="finMonth" value="${esc(ym)}" />
          <button type="button" class="icon-btn" id="finNext" aria-label="Próximo mês"><i data-lucide="chevron-right"></i></button>
          <button type="button" class="btn btn--ghost btn--sm" id="finToday">Mês atual</button>
        </div>
        <button type="button" class="btn btn--gold btn--sm" id="newExpense"><i data-lucide="plus"></i> Nova despesa</button>
      </div>

      <div class="stats stats--fin">
        ${statCard('wallet', money(cur.revenue), `Faturamento realizado · ${cur.done.length} atendimento(s)`)}
        ${statCard('trending-up', money(cur.forecast), `A receber (agendados) · ${cur.open.length}`)}
        ${statCard('receipt', money(cur.costs), `Despesas do mês · ${cur.exp.length} lançamento(s)`)}
        <div class="stat stat--${cur.profit >= 0 ? 'pos' : 'neg'}"><span class="stat__icon"><i data-lucide="${cur.profit >= 0 ? 'piggy-bank' : 'alert-triangle'}"></i></span><span class="stat__value">${money(cur.profit)}</span><span class="stat__label">${cur.profit >= 0 ? 'Lucro' : 'Prejuízo'} do mês${cur.revenue && cur.profit >= 0 ? ` · margem ${margin}%` : ''}</span></div>
      </div>

      <div class="fin-mini">
        <div><span>Ticket médio</span><strong>${money(cur.ticket)}</strong></div>
        <div><span>Descontos (cupons)</span><strong>${money(cur.discounts)}</strong></div>
        <div><span>Cancelamentos</span><strong>${cur.canceled}</strong></div>
        <div><span>Previsão do mês (realizado + agendado − despesas)</span><strong>${money(cur.revenue + cur.forecast - cur.costs)}</strong></div>
        <div><span>Acumulado ${esc(year)}: faturamento</span><strong>${money(yRevenue)}</strong></div>
        <div><span>Acumulado ${esc(year)}: lucro</span><strong>${money(yRevenue - yCosts)}</strong></div>
      </div>

      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="bar-chart-3"></i> Faturamento x despesas</h2><p class="card__subtitle muted">Últimos 6 meses até ${esc(monthLabel(ym, true))}. Passe o mouse nas barras para ver os valores.</p></div>
          <div class="fin-legend" aria-hidden="true"><span><i class="fin-dot fin-dot--rev"></i> Faturamento</span><span><i class="fin-dot fin-dot--exp"></i> Despesas</span></div>
        </div>
        <div class="fin-chart" role="img" aria-label="Gráfico de faturamento e despesas dos últimos 6 meses; os valores estão na tabela abaixo">
          ${months.map((m) => `
            <div class="fin-chart__col${m.ym === ym ? ' is-current' : ''}" tabindex="0" data-tip="${esc(`${monthLabel(m.ym, true)}\nFaturamento: ${money(m.revenue)}\nDespesas: ${money(m.costs)}\n${m.profit >= 0 ? 'Lucro' : 'Prejuízo'}: ${money(m.profit)}`)}">
              <div class="fin-chart__bars">
                <span class="fin-bar fin-bar--rev" style="height:${(m.revenue / maxBar) * 100}%"></span>
                <span class="fin-bar fin-bar--exp" style="height:${(m.costs / maxBar) * 100}%"></span>
              </div>
              <span class="fin-chart__label">${esc(monthLabel(m.ym))}</span>
              <div class="fin-tip" role="tooltip"></div>
            </div>`).join('')}
        </div>
        <details class="fin-table-toggle">
          <summary>Ver em tabela</summary>
          <div class="table-wrap"><table class="table table--responsive">
            <thead><tr><th>Mês</th><th>Faturamento</th><th>Despesas</th><th>Resultado</th></tr></thead>
            <tbody>${months.map((m) => `<tr><td data-label="Mês">${esc(monthLabel(m.ym, true))}</td><td data-label="Faturamento">${money(m.revenue)}</td><td data-label="Despesas">${money(m.costs)}</td><td data-label="Resultado" class="${m.profit >= 0 ? 'fin-pos' : 'fin-neg'}">${money(m.profit)}</td></tr>`).join('')}</tbody>
          </table></div>
        </details>
      </div>

      <div class="admin-grid admin-grid--fin">
        <div class="card">
          <div class="card__head"><div><h2 class="card__title"><i data-lucide="sparkles"></i> Faturamento por procedimento</h2><p class="card__subtitle muted">Atendimentos concluídos em ${esc(monthLabel(ym, true))}.</p></div></div>
          ${svcRows.length ? `<ul class="fin-rank">${svcRows.map((r) => `
            <li>
              <div class="fin-rank__top"><span>${esc(r.name)} <small class="muted">· ${r.qty}x</small></span><strong>${money(r.total)}</strong></div>
              <div class="fin-rank__track"><span style="width:${pct(r.total, cur.revenue)}%"></span></div>
            </li>`).join('')}</ul>` : '<div class="empty-state">Nenhum atendimento concluído neste mês. Marque os agendamentos como <strong>Concluído</strong> na aba Agenda para somarem aqui.</div>'}
        </div>
        <div class="card">
          <div class="card__head"><div><h2 class="card__title"><i data-lucide="pie-chart"></i> Despesas por categoria</h2><p class="card__subtitle muted">${esc(monthLabel(ym, true))}</p></div></div>
          ${catRows.length ? `<ul class="fin-rank fin-rank--exp">${catRows.map(([k, v]) => `
            <li>
              <div class="fin-rank__top"><span>${esc(EXPENSE_CATEGORIES[k] || k)}</span><strong>${money(v)} <small class="muted">${pct(v, cur.costs)}%</small></strong></div>
              <div class="fin-rank__track"><span style="width:${pct(v, cur.costs)}%"></span></div>
            </li>`).join('')}</ul>` : '<div class="empty-state">Nenhuma despesa lançada neste mês.</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="receipt"></i> Despesas de ${esc(monthLabel(ym, true))}</h2><p class="card__subtitle muted">Despesas <strong>fixas</strong> (aluguel, internet…) se repetem todo mês automaticamente.</p></div>
          <button type="button" class="btn btn--outline btn--sm" id="newExpense2"><i data-lucide="plus"></i> Adicionar</button>
        </div>
        <div class="table-wrap">
          <table class="table table--responsive">
            <thead><tr><th>Descrição</th><th>Categoria</th><th>Data</th><th>Tipo</th><th>Valor</th><th></th></tr></thead>
            <tbody>
              ${cur.exp.length ? cur.exp.slice().sort((a, b) => b.amount - a.amount).map((e) => `<tr>
                <td data-label="Descrição"><strong>${esc(e.description || EXPENSE_CATEGORIES[e.category] || 'Despesa')}</strong></td>
                <td data-label="Categoria">${esc(EXPENSE_CATEGORIES[e.category] || e.category)}</td>
                <td data-label="Data">${e.recurring ? `Todo dia ${esc(e.date.slice(8, 10))}` : fmtDate(e.date)}</td>
                <td data-label="Tipo">${e.recurring ? '<span class="badge badge--info"><i data-lucide="repeat"></i> Fixa mensal</span>' : '<span class="badge badge--neutral">Avulsa</span>'}</td>
                <td data-label="Valor"><strong>${money(e.amount)}</strong></td>
                <td data-label=""><div class="actions">
                  <button type="button" class="icon-action" data-edit-exp="${esc(e.id)}" aria-label="Editar despesa"><i data-lucide="pencil"></i></button>
                  <button type="button" class="icon-action icon-action--danger" data-del-exp="${esc(e.id)}" aria-label="Excluir despesa"><i data-lucide="trash-2"></i></button>
                </div></td>
              </tr>`).join('') : '<tr><td colspan="6" data-label=""><div class="empty-state" style="width:100%">Nenhuma despesa neste mês. Clique em <strong>Nova despesa</strong> para lançar aluguel, produtos, contas etc.</div></td></tr>'}
            </tbody>
            ${cur.exp.length ? `<tfoot><tr><td colspan="4" data-label=""><strong>Total</strong></td><td data-label="Total"><strong>${money(cur.costs)}</strong></td><td data-label=""></td></tr></tfoot>` : ''}
          </table>
        </div>
      </div>`;
    refreshIcons();

    const go = (m) => { if (/^\d{4}-\d{2}$/.test(m)) { admin.financeMonth = m; renderFinanceAdmin(); } };
    $('#finPrev').addEventListener('click', () => go(shiftMonth(ym, -1)));
    $('#finNext').addEventListener('click', () => go(shiftMonth(ym, 1)));
    $('#finToday').addEventListener('click', () => go(todayISO().slice(0, 7)));
    $('#finMonth').addEventListener('change', (e) => go(e.target.value));
    $('#newExpense').addEventListener('click', () => openExpenseForm(null));
    $('#newExpense2').addEventListener('click', () => openExpenseForm(null));

    /* Tooltip do gráfico */
    $$('.fin-chart__col', panel).forEach((col) => {
      const tip = $('.fin-tip', col);
      const show = () => { tip.textContent = col.dataset.tip; col.classList.add('is-hover'); };
      const hide = () => col.classList.remove('is-hover');
      col.addEventListener('mouseenter', show); col.addEventListener('focus', show);
      col.addEventListener('mouseleave', hide); col.addEventListener('blur', hide);
    });

    panel.onclick = async (e) => {
      const edit = e.target.closest('[data-edit-exp]');
      const del = e.target.closest('[data-del-exp]');
      if (edit) openExpenseForm(expenses.find((x) => x.id === edit.dataset.editExp));
      if (del) {
        const x = expenses.find((y) => y.id === del.dataset.delExp);
        const ok = await confirmDialog({
          title: 'Excluir despesa?',
          message: x.recurring ? `"${x.description || 'Despesa'}" é fixa: será removida de todos os meses.` : `"${x.description || 'Despesa'}" será removida.`,
          confirmText: 'Excluir'
        });
        if (!ok) return;
        try { await Api.remove('expenses', x.id); toast('Despesa excluída.'); renderFinanceAdmin(); }
        catch (err) { toast(errorMessage(err), 'error'); }
      }
    };
  }

  function openExpenseForm(x) {
    const ym = admin.financeMonth || todayISO().slice(0, 7);
    const defDate = todayISO().startsWith(ym) ? todayISO() : `${ym}-05`;
    const v = x || { description: '', category: 'aluguel', amount: '', date: defDate, recurring: true, endMonth: '' };
    openFormModal({
      title: x ? 'Editar despesa' : 'Nova despesa',
      submitText: x ? 'Salvar' : 'Adicionar despesa',
      body: `
        <div class="form-grid">
          <div class="field"><label for="exCat">Categoria</label><select id="exCat" name="category">${Object.entries(EXPENSE_CATEGORIES).map(([k, l]) => `<option value="${k}" ${v.category === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="exAmount">Valor (R$)</label><input id="exAmount" name="amount" inputmode="decimal" placeholder="Ex.: 1.500,00" value="${v.amount !== '' ? esc(String(v.amount).replace('.', ',')) : ''}" /></div>
          <div class="field field--full"><label for="exDesc">Descrição</label><input id="exDesc" name="description" maxlength="60" placeholder="Ex.: Aluguel da sala, Compra de ácido hialurônico" value="${esc(v.description || '')}" /></div>
          <div class="field"><label for="exDate">Data (vencimento/pagamento)</label><input id="exDate" name="date" type="date" value="${esc(v.date)}" /></div>
          <div class="field" style="justify-content:flex-end">${switchHtml('recurring', v.recurring, 'Despesa fixa (repete todo mês)')}</div>
          <div class="field field--full" id="exEndWrap" ${v.recurring ? '' : 'hidden'}><label for="exEnd">Repetir até (opcional)</label><input id="exEnd" name="endMonth" type="month" value="${esc(v.endMonth || '')}" /><small class="hint">Deixe em branco para repetir sem data de término.</small></div>
        </div>`,
      onOpen: (form) => {
        const sw = form.elements.recurring;
        sw.addEventListener('change', () => { $('#exEndWrap').hidden = !sw.checked; });
      },
      onSubmit: async (form) => {
        const el = form.elements;
        const data = {
          category: el.category.value, description: el.description.value.trim(), amount: parseMoney(el.amount.value),
          date: el.date.value, recurring: el.recurring.checked, endMonth: el.recurring.checked ? el.endMonth.value : ''
        };
        const errors = {};
        if (!(data.amount > 0)) errors.amount = 'Informe um valor maior que zero.';
        if (!isValidISODate(data.date)) errors.date = 'Informe uma data válida.';
        if (data.endMonth && data.endMonth < data.date.slice(0, 7)) errors.endMonth = 'Deve ser igual ou depois do mês de início.';
        if (!showErrors(form, errors)) return false;
        if (x) await Api.update('expenses', x.id, data); else await Api.create('expenses', data);
        toast(x ? 'Despesa atualizada.' : 'Despesa adicionada.');
        renderFinanceAdmin();
      }
    });
  }

  /* ---------- 8.1 Dashboard & Agenda ---------- */
  async function renderDashboard() {
    const [appts, blocks, expenses] = await Promise.all([Api.list('appointments'), Api.list('blocks'), Api.list('expenses')]);
    const today = todayISO();
    const monthPrefix = today.slice(0, 7);
    const f = admin.filter;

    /* Faturado = atendimentos concluídos. Saídas = despesas lançadas. */
    const fin = financeMonth(appts, expenses, monthPrefix);
    const doneToday = fin.done.filter((a) => a.date === today);
    const revToday = sum(doneToday, (a) => a.finalPrice);
    /* Saídas de hoje: avulsas com data de hoje + fixas que vencem neste dia do mês */
    const expToday = fin.exp.filter((e) => (e.recurring ? e.date.slice(8, 10) === today.slice(8, 10) : e.date === today));
    const costToday = sum(expToday, (e) => e.amount);
    const toReceiveToday = sum(fin.open.filter((a) => a.date === today), (a) => a.finalPrice);
    const pending = appts.filter((a) => a.status === 'pendente' && a.date >= today).length;

    /* Quem está marcada: hoje + próximos 6 dias */
    const until = toISODate(addDays(new Date(), 6));
    const booked = appts
      .filter((a) => a.status !== 'cancelado' && a.date >= today && a.date <= until)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const byDay = booked.reduce((m, a) => { (m[a.date] = m[a.date] || []).push(a); return m; }, {});
    const dayLabel = (iso) => {
      if (iso === today) return 'Hoje';
      if (iso === toISODate(addDays(new Date(), 1))) return 'Amanhã';
      return parseISODate(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
    };
    const moneyLine = (label, value, cls = '') => `<div class="dash-fin__row ${cls}"><span>${label}</span><strong>${money(value)}</strong></div>`;

    const panel = $('#panel-dashboard');
    panel.innerHTML = `
      <div class="dash-fin">
        <div class="card dash-fin__card">
          <h2 class="card__title"><i data-lucide="sun"></i> Hoje <small class="muted">${parseISODate(today).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })}</small></h2>
          ${moneyLine(`<i data-lucide="arrow-down-circle"></i> Faturado <small class="muted">${doneToday.length} atendimento(s) concluído(s)</small>`, revToday, 'is-in')}
          ${moneyLine(`<i data-lucide="arrow-up-circle"></i> Saídas <small class="muted">${expToday.length} despesa(s)</small>`, costToday, 'is-out')}
          ${moneyLine('Saldo do dia', revToday - costToday, `is-total ${revToday - costToday >= 0 ? 'is-pos' : 'is-neg'}`)}
          <p class="dash-fin__hint muted"><i data-lucide="clock"></i> Ainda a receber hoje: <strong>${money(toReceiveToday)}</strong> · ${pending} aguardando confirmação</p>
        </div>
        <div class="card dash-fin__card">
          <h2 class="card__title"><i data-lucide="calendar-range"></i> Este mês <small class="muted">${esc(monthLabel(monthPrefix, true))}</small></h2>
          ${moneyLine(`<i data-lucide="arrow-down-circle"></i> Faturado <small class="muted">${fin.done.length} atendimento(s)</small>`, fin.revenue, 'is-in')}
          ${moneyLine(`<i data-lucide="arrow-up-circle"></i> Saídas <small class="muted">${fin.exp.length} despesa(s)</small>`, fin.costs, 'is-out')}
          ${moneyLine(fin.profit >= 0 ? 'Lucro do mês' : 'Prejuízo do mês', fin.profit, `is-total ${fin.profit >= 0 ? 'is-pos' : 'is-neg'}`)}
          <p class="dash-fin__hint muted"><i data-lucide="trending-up"></i> Ainda a receber no mês: <strong>${money(fin.forecast)}</strong> · <button type="button" class="link-btn" data-goto-panel="finance">ver Financeiro</button></p>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="users"></i> Quem está marcada</h2><p class="card__subtitle muted">Hoje e próximos 6 dias · ${booked.length} atendimento(s)</p></div>
          <button type="button" class="btn btn--outline btn--sm" data-goto-panel="agenda"><i data-lucide="calendar-days"></i> Abrir agenda</button>
        </div>
        ${booked.length ? `<div class="dash-days">${Object.entries(byDay).map(([iso, list]) => `
          <div class="dash-day${iso === today ? ' is-today' : ''}">
            <h3 class="dash-day__title">${esc(dayLabel(iso))} <span>${list.length}</span></h3>
            <ul class="dash-list">${list.map((a) => `
              <li class="dash-item dash-item--${esc(a.status)}" data-goto-agenda="${esc(a.date)}" tabindex="0" role="button" aria-label="${esc(`${a.time} ${a.clientName} ${a.serviceName}`)}">
                <span class="dash-item__time">${esc(a.time)}</span>
                <span class="dash-item__info"><strong>${esc(a.clientName)}</strong><span>${esc(a.serviceName)}</span></span>
                <span class="dash-item__end">${statusBadge(a.status)}<small>${money(a.finalPrice)}</small></span>
              </li>`).join('')}</ul>
          </div>`).join('')}</div>` : '<div class="empty-state"><i data-lucide="calendar-x"></i><p>Nenhuma cliente marcada para os próximos 7 dias. Envie o link de agendamento na aba Clientes.</p></div>'}
      </div>
      <div class="admin-grid admin-grid--2">
        <div class="card">
          <div class="card__head">
            <div><h2 class="card__title"><i data-lucide="calendar-check"></i> Agenda</h2><p class="card__subtitle muted">Altere o status direto na lista.</p></div>
            <div class="seg" id="rangeSeg">
              ${[['today', 'Hoje'], ['upcoming', 'Próximos'], ['past', 'Anteriores'], ['all', 'Todos']].map(([k, l]) => `<button type="button" data-range="${k}" class="${f.range === k && !f.date ? 'is-active' : ''}">${l}</button>`).join('')}
            </div>
          </div>
          <div class="toolbar">
            <div class="field"><label for="fDate">Data</label><input type="date" id="fDate" value="${esc(f.date)}" /></div>
            <div class="field"><label for="fStatus">Status</label>
              <select id="fStatus"><option value="">Todos</option>${Object.entries(STATUSES).map(([k, l]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="field"><label for="fSearch">Buscar</label><input type="search" id="fSearch" placeholder="Cliente ou serviço" value="${esc(f.q)}" /></div>
            <button type="button" class="btn btn--ghost btn--sm" id="fClear"><i data-lucide="rotate-ccw"></i> Limpar</button>
          </div>
          <div class="table-wrap">
            <table class="table table--responsive">
              <thead><tr><th>Cliente</th><th>Serviço</th><th>Data / hora</th><th>Valor</th><th>Status</th><th></th></tr></thead>
              <tbody id="apptBody"></tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card__head"><div><h2 class="card__title"><i data-lucide="ban"></i> Bloqueio de horários</h2><p class="card__subtitle muted">Folgas, feriados, manutenção ou compromissos.</p></div></div>
          <form id="blockForm" novalidate>
            <div class="field"><label for="blDate">Data</label><input type="date" id="blDate" name="date" min="${today}" /></div>
            <label class="check" style="margin-bottom:14px"><input type="checkbox" name="allDay" id="blAllDay" /> Bloquear o dia inteiro</label>
            <div class="form-grid" id="blTimes">
              <div class="field"><label for="blStart">Início</label><input type="time" id="blStart" name="start" value="12:00" step="900" /></div>
              <div class="field"><label for="blEnd">Fim</label><input type="time" id="blEnd" name="end" value="13:00" step="900" /></div>
            </div>
            <div class="field"><label for="blReason">Motivo (interno)</label><input type="text" id="blReason" name="reason" maxlength="60" placeholder="Ex.: Feriado, curso, manutenção" /></div>
            <button type="submit" class="btn btn--dark btn--block"><i data-lucide="plus"></i> Adicionar bloqueio</button>
          </form>
          <ul class="block-list" id="blockList"></ul>
        </div>
      </div>`;

    renderApptTable(appts);
    renderBlockList(blocks);
    refreshIcons();
    $$('[data-goto-panel]', panel).forEach((b) => b.addEventListener('click', () => switchPanel(b.dataset.gotoPanel)));
    $$('.dash-item[data-goto-agenda]', panel).forEach((li) => {
      const go = () => { admin.agendaOpts = { date: li.dataset.gotoAgenda }; switchPanel('agenda'); };
      li.addEventListener('click', go);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });

    /* Filtros */
    $('#rangeSeg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-range]');
      if (!b) return;
      f.range = b.dataset.range; f.date = '';
      $('#fDate').value = '';
      $$('#rangeSeg button').forEach((x) => x.classList.toggle('is-active', x === b));
      renderApptTable(appts);
    });
    $('#fDate').addEventListener('change', (e) => {
      f.date = e.target.value;
      $$('#rangeSeg button').forEach((x) => x.classList.toggle('is-active', !f.date && x.dataset.range === f.range));
      renderApptTable(appts);
    });
    $('#fStatus').addEventListener('change', (e) => { f.status = e.target.value; renderApptTable(appts); });
    $('#fSearch').addEventListener('input', debounce((e) => { f.q = e.target.value.trim(); renderApptTable(appts); }, 200));
    $('#fClear').addEventListener('click', () => { Object.assign(f, { range: 'upcoming', date: '', status: '', q: '' }); renderDashboard(); });

    /* Ações da tabela */
    const body = $('#apptBody');
    body.addEventListener('change', async (e) => {
      const sel = e.target.closest('.status-select');
      if (!sel) return;
      try {
        await Api.update('appointments', sel.dataset.id, { status: sel.value });
        toast(`Status alterado para "${STATUSES[sel.value]}".`);
        renderDashboard();
        syncSite();
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
    body.addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del-appt]');
      if (!del) return;
      const ok = await confirmDialog({ title: 'Excluir agendamento?', message: 'O horário será liberado e o registro removido permanentemente.', confirmText: 'Excluir' });
      if (!ok) return;
      try { await Api.remove('appointments', del.dataset.delAppt); toast('Agendamento excluído.'); renderDashboard(); syncSite(); }
      catch (err) { toast(errorMessage(err), 'error'); }
    });

    /* Bloqueios */
    const bForm = $('#blockForm');
    const syncAllDay = () => { $('#blTimes').hidden = $('#blAllDay').checked; };
    $('#blAllDay').addEventListener('change', syncAllDay);
    bForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors(bForm);
      const data = {
        date: bForm.elements.date.value,
        allDay: bForm.elements.allDay.checked,
        start: bForm.elements.start.value,
        end: bForm.elements.end.value,
        reason: bForm.elements.reason.value.trim()
      };
      const errors = {};
      if (!isValidISODate(data.date)) errors.date = 'Escolha a data.';
      else if (data.date < todayISO()) errors.date = 'A data não pode estar no passado.';
      if (!data.allDay) {
        if (!isValidTime(data.start)) errors.start = 'Hora inválida.';
        if (!isValidTime(data.end)) errors.end = 'Hora inválida.';
        if (!errors.start && !errors.end && toMin(data.end) <= toMin(data.start)) errors.end = 'O fim deve ser depois do início.';
      }
      if (!showErrors(bForm, errors)) return;
      if (data.allDay) { data.start = ''; data.end = ''; }
      try {
        await Api.create('blocks', data);
        const conflicts = appts.filter((a) => a.date === data.date && a.status !== 'cancelado' &&
          (data.allDay || (toMin(a.time) < toMin(data.end) && toMin(a.time) + a.duration > toMin(data.start))));
        toast('Bloqueio adicionado.');
        if (conflicts.length) toast(`Atenção: há ${conflicts.length} agendamento(s) nesse período. Reagende-os se necessário.`, 'info');
        renderDashboard();
        syncSite();
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
    $('#blockList').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-block]');
      if (!btn) return;
      try { await Api.remove('blocks', btn.dataset.delBlock); toast('Bloqueio removido.'); renderDashboard(); syncSite(); }
      catch (err) { toast(errorMessage(err), 'error'); }
    });
  }

  function renderApptTable(appts) {
    const f = admin.filter;
    const today = todayISO();
    const q = f.q.toLowerCase();
    let list = appts.filter((a) => {
      if (f.date) { if (a.date !== f.date) return false; }
      else if (f.range === 'today' && a.date !== today) return false;
      else if (f.range === 'upcoming' && a.date < today) return false;
      else if (f.range === 'past' && a.date >= today) return false;
      if (f.status && a.status !== f.status) return false;
      if (q && !`${a.clientName} ${a.serviceName} ${a.phone}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = f.range === 'past' ? -1 : 1;
    list = list.sort((a, b) => dir * `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));

    $('#apptBody').innerHTML = list.length ? list.map((a) => `
      <tr>
        <td data-label="Cliente"><div><strong>${esc(a.clientName)}</strong><small>${esc(formatPhone(a.phone))}</small></div></td>
        <td data-label="Serviço">${esc(a.serviceName)}<small>${esc(a.duration)} min</small></td>
        <td data-label="Data / hora"><div><strong>${fmtDate(a.date)}</strong><small>${esc(a.time)} · ${weekdayOf(a.date).slice(0, 3)}</small></div></td>
        <td data-label="Valor"><div><strong>${money(a.finalPrice)}</strong>${a.coupon ? `<small>${esc(a.coupon)} (−${money(a.discount)})</small>` : ''}</div></td>
        <td data-label="Status">
          <select class="status-select" data-id="${esc(a.id)}" data-status="${esc(a.status)}" aria-label="Status do agendamento de ${esc(a.clientName)}">
            ${Object.entries(STATUSES).map(([k, l]) => `<option value="${k}" ${a.status === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </td>
        <td data-label="">
          <div class="actions">
            <a class="icon-action icon-action--wa" href="${esc(waLink('55' + a.phone, `Olá, ${a.clientName.split(' ')[0]}! Aqui é da ${state.settings.clinicName}. Sobre seu horário de ${a.serviceName} em ${fmtDate(a.date)} às ${a.time}…`))}" target="_blank" rel="noopener" title="Falar com a cliente" aria-label="Enviar WhatsApp para ${esc(a.clientName)}">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893A11.821 11.821 0 0012.05 0zm5.422 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51l-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/></svg>
            </a>
            <button type="button" class="icon-action icon-action--danger" data-del-appt="${esc(a.id)}" title="Excluir" aria-label="Excluir agendamento de ${esc(a.clientName)}"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`).join('')
      : `<tr><td colspan="6" data-label=""><div class="empty-state" style="width:100%">Nenhum agendamento encontrado com esses filtros.</div></td></tr>`;
    refreshIcons();
  }

  function renderBlockList(blocks) {
    const today = todayISO();
    const list = blocks.filter((b) => b.date >= today).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
    $('#blockList').innerHTML = list.length ? list.map((b) => `
      <li>
        <div><strong>${fmtDate(b.date)} · ${b.allDay ? 'Dia inteiro' : `${esc(b.start)} – ${esc(b.end)}`}</strong><small>${esc(b.reason || 'Sem motivo informado')}</small></div>
        <button type="button" class="icon-action icon-action--danger" data-del-block="${esc(b.id)}" aria-label="Remover bloqueio"><i data-lucide="trash-2"></i></button>
      </li>`).join('')
      : '<li><small>Nenhum bloqueio futuro.</small></li>';
  }

  /* ---------- 8.2 Serviços & Preços ---------- */
  async function renderServicesAdmin() {
    const services = await Api.list('services');
    const panel = $('#panel-services');
    panel.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="list"></i> Procedimentos (${services.length})</h2><p class="card__subtitle muted">Alterações refletem imediatamente no site e na tabela de preços.</p></div>
          <button type="button" class="btn btn--gold btn--sm" id="newService"><i data-lucide="plus"></i> Novo serviço</button>
        </div>
        <div class="table-wrap">
          <table class="table table--responsive">
            <thead><tr><th></th><th>Procedimento</th><th>Categoria</th><th>Duração</th><th>Preço</th><th>Ativo</th><th></th></tr></thead>
            <tbody>
              ${services.length ? services.map((s) => `
                <tr>
                  <td data-label=""><img class="thumb" src="${esc(safeUrl(s.image))}" alt="" loading="lazy" /></td>
                  <td data-label="Procedimento"><div><strong>${esc(s.name)}</strong>${s.badge ? `<small>${s.badge === 'popular' ? 'Mais procurado' : 'Promoção'}${s.featured ? ' · Destaque' : ''}</small>` : s.featured ? '<small>Destaque na home</small>' : ''}</div></td>
                  <td data-label="Categoria">${esc(CATEGORIES[s.category] || s.category)}</td>
                  <td data-label="Duração">${esc(s.duration)} min</td>
                  <td data-label="Preço">${priceHtml(s)}</td>
                  <td data-label="Ativo">${switchHtml('', s.active, '', `data-toggle-service="${esc(s.id)}" aria-label="Ativar ${esc(s.name)}"`)}</td>
                  <td data-label=""><div class="actions">
                    <button type="button" class="icon-action" data-edit-service="${esc(s.id)}" aria-label="Editar ${esc(s.name)}"><i data-lucide="pencil"></i></button>
                    <button type="button" class="icon-action icon-action--danger" data-del-service="${esc(s.id)}" aria-label="Excluir ${esc(s.name)}"><i data-lucide="trash-2"></i></button>
                  </div></td>
                </tr>`).join('') : '<tr><td colspan="7" data-label=""><div class="empty-state" style="width:100%">Nenhum serviço cadastrado.</div></td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    refreshIcons();

    $('#newService').addEventListener('click', () => openServiceForm(null));
    panel.firstElementChild.addEventListener('change', async (e) => {
      const t = e.target.closest('[data-toggle-service]');
      if (!t) return;
      try {
        await Api.update('services', t.dataset.toggleService, { active: t.checked });
        toast(t.checked ? 'Serviço ativado e visível no site.' : 'Serviço desativado (oculto no site).');
        syncSite();
      } catch (err) { t.checked = !t.checked; toast(errorMessage(err), 'error'); }
    });
    panel.firstElementChild.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit-service]');
      const del = e.target.closest('[data-del-service]');
      if (edit) openServiceForm(services.find((s) => s.id === edit.dataset.editService));
      if (del) {
        const svc = services.find((s) => s.id === del.dataset.delService);
        const ok = await confirmDialog({ title: 'Excluir serviço?', message: `"${svc.name}" será removido do site. Agendamentos existentes são mantidos no histórico.`, confirmText: 'Excluir' });
        if (!ok) return;
        try { await Api.remove('services', svc.id); toast('Serviço excluído.'); renderServicesAdmin(); syncSite(); }
        catch (err) { toast(errorMessage(err), 'error'); }
      }
    });
  }

  function openServiceForm(s) {
    const v = s || { name: '', category: 'facial', description: '', duration: 60, price: '', oldPrice: '', badge: '', featured: false, active: true, image: '' };
    openFormModal({
      title: s ? 'Editar serviço' : 'Novo serviço',
      body: `
        <div class="form-grid">
          <div class="field field--full"><label for="sName">Nome do procedimento</label><input id="sName" name="name" maxlength="80" value="${esc(v.name)}" /></div>
          <div class="field"><label for="sCat">Categoria</label><select id="sCat" name="category">${Object.entries(CATEGORIES).map(([k, l]) => `<option value="${k}" ${v.category === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="sBadge">Selo</label><select id="sBadge" name="badge">
            <option value="" ${!v.badge ? 'selected' : ''}>Nenhum</option><option value="popular" ${v.badge === 'popular' ? 'selected' : ''}>Mais procurado</option><option value="promo" ${v.badge === 'promo' ? 'selected' : ''}>Promoção</option></select></div>
          <div class="field field--full"><label for="sDesc">Descrição</label><textarea id="sDesc" name="description" rows="3" maxlength="300">${esc(v.description)}</textarea></div>
          <div class="field"><label for="sDur">Duração (min)</label><input id="sDur" name="duration" type="number" min="10" max="480" step="5" value="${esc(v.duration)}" /></div>
          <div class="field"><label for="sPrice">Preço (R$)</label><input id="sPrice" name="price" inputmode="decimal" placeholder="180,00" value="${v.price !== '' ? esc(String(v.price).replace('.', ',')) : ''}" /></div>
          <div class="field"><label for="sReturn">Retorno recomendado (dias)</label><input id="sReturn" name="returnDays" type="number" min="0" max="730" value="${esc(returnDaysOf(s || v))}" /><small class="hint">Para o lembrete de manutenção. 0 = sem lembrete.</small></div>
          <div class="field"><label for="sOld">Preço anterior (opcional)</label><input id="sOld" name="oldPrice" inputmode="decimal" placeholder="Para promoções" value="${v.oldPrice ? esc(String(v.oldPrice).replace('.', ',')) : ''}" /></div>
          <div class="field" style="justify-content:flex-end;gap:12px">
            ${switchHtml('active', v.active, 'Ativo no site')}
            ${switchHtml('featured', v.featured, 'Destaque na página inicial')}
          </div>
          ${imageField('image', v.image, 'Foto ilustrativa')}
        </div>`,
      onSubmit: async (form) => {
        const el = form.elements;
        const data = {
          name: el.name.value.trim(), category: el.category.value, badge: el.badge.value,
          description: el.description.value.trim(), duration: Number(el.duration.value),
          price: parseMoney(el.price.value), oldPrice: el.oldPrice.value.trim() ? parseMoney(el.oldPrice.value) : null,
          active: el.active.checked, featured: el.featured.checked, image: el.image.value.trim(),
          returnDays: Math.max(0, Math.min(730, Math.round(Number(el.returnDays.value) || 0)))
        };
        const errors = {};
        if (data.name.length < 3) errors.name = 'Informe o nome (mín. 3 caracteres).';
        if (!CATEGORIES[data.category]) errors.category = 'Categoria inválida.';
        if (data.description.length < 10) errors.description = 'Descreva o procedimento (mín. 10 caracteres).';
        if (!Number.isInteger(data.duration) || data.duration < 10 || data.duration > 480) errors.duration = 'Entre 10 e 480 minutos.';
        if (!(data.price >= 0)) errors.price = 'Preço inválido (ex.: 180,00).';
        if (data.oldPrice !== null && !(data.oldPrice > data.price)) errors.oldPrice = 'Deve ser maior que o preço atual.';
        if (!validImageValue(data.image)) errors.image = 'URL de imagem inválida (use http/https).';
        if (!showErrors(form, errors)) return false;
        if (!data.image) data.image = PLACEHOLDER;
        if (s) await Api.update('services', s.id, data); else await Api.create('services', data);
        toast(s ? 'Serviço atualizado.' : 'Serviço criado.');
        renderServicesAdmin();
        syncSite();
      }
    });
  }

  /* ---------- 8.3 Cupons ---------- */
  async function renderCouponsAdmin() {
    const [coupons, appts] = await Promise.all([Api.list('coupons'), Api.list('appointments')]);
    const today = todayISO();
    const uses = (code) => appts.filter((a) => a.coupon === code && a.status !== 'cancelado').length;
    const panel = $('#panel-coupons');
    panel.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="ticket"></i> Cupons de desconto</h2><p class="card__subtitle muted">Clientes aplicam o código no formulário de agendamento.</p></div>
          <button type="button" class="btn btn--gold btn--sm" id="newCoupon"><i data-lucide="plus"></i> Novo cupom</button>
        </div>
        <div class="table-wrap">
          <table class="table table--responsive">
            <thead><tr><th>Código</th><th>Desconto</th><th>Validade</th><th>Usos</th><th>Ativo</th><th></th></tr></thead>
            <tbody>
              ${coupons.length ? coupons.map((c) => {
                const expired = c.validUntil && c.validUntil < today;
                return `<tr>
                  <td data-label="Código"><strong>${esc(c.code)}</strong></td>
                  <td data-label="Desconto">${c.type === 'percent' ? `${esc(c.value)}% OFF` : `${money(c.value)} OFF`}</td>
                  <td data-label="Validade">${c.validUntil ? fmtDate(c.validUntil) : 'Sem validade'} ${expired ? '<span class="badge badge--danger">Expirado</span>' : ''}</td>
                  <td data-label="Usos">${uses(c.code)}</td>
                  <td data-label="Ativo">${switchHtml('', c.active, '', `data-toggle-coupon="${esc(c.id)}" aria-label="Ativar cupom ${esc(c.code)}"`)}</td>
                  <td data-label=""><div class="actions">
                    <button type="button" class="icon-action" data-edit-coupon="${esc(c.id)}" aria-label="Editar ${esc(c.code)}"><i data-lucide="pencil"></i></button>
                    <button type="button" class="icon-action icon-action--danger" data-del-coupon="${esc(c.id)}" aria-label="Excluir ${esc(c.code)}"><i data-lucide="trash-2"></i></button>
                  </div></td>
                </tr>`;
              }).join('') : '<tr><td colspan="6" data-label=""><div class="empty-state" style="width:100%">Nenhum cupom cadastrado.</div></td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    refreshIcons();

    $('#newCoupon').addEventListener('click', () => openCouponForm(null));
    panel.firstElementChild.addEventListener('change', async (e) => {
      const t = e.target.closest('[data-toggle-coupon]');
      if (!t) return;
      try { await Api.update('coupons', t.dataset.toggleCoupon, { active: t.checked }); toast(t.checked ? 'Cupom ativado.' : 'Cupom desativado.'); }
      catch (err) { t.checked = !t.checked; toast(errorMessage(err), 'error'); }
    });
    panel.firstElementChild.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit-coupon]');
      const del = e.target.closest('[data-del-coupon]');
      if (edit) openCouponForm(coupons.find((c) => c.id === edit.dataset.editCoupon));
      if (del) {
        const c = coupons.find((x) => x.id === del.dataset.delCoupon);
        const ok = await confirmDialog({ title: 'Excluir cupom?', message: `O cupom ${c.code} deixará de funcionar imediatamente.`, confirmText: 'Excluir' });
        if (!ok) return;
        try { await Api.remove('coupons', c.id); toast('Cupom excluído.'); renderCouponsAdmin(); }
        catch (err) { toast(errorMessage(err), 'error'); }
      }
    });
  }

  function openCouponForm(c) {
    const v = c || { code: '', type: 'percent', value: 10, validUntil: toISODate(addDays(new Date(), 30)), active: true };
    openFormModal({
      title: c ? `Editar cupom ${c.code}` : 'Novo cupom',
      body: `
        <div class="form-grid">
          <div class="field field--full"><label for="cCode">Código</label><input id="cCode" name="code" maxlength="20" value="${esc(v.code)}" placeholder="Ex.: BEMVINDA10" style="text-transform:uppercase" /></div>
          <div class="field"><label for="cType">Tipo</label><select id="cType" name="type"><option value="percent" ${v.type === 'percent' ? 'selected' : ''}>Porcentagem (%)</option><option value="fixed" ${v.type === 'fixed' ? 'selected' : ''}>Valor fixo (R$)</option></select></div>
          <div class="field"><label for="cValue">Valor do desconto</label><input id="cValue" name="value" inputmode="decimal" value="${esc(String(v.value).replace('.', ','))}" /></div>
          <div class="field"><label for="cValid">Válido até</label><input id="cValid" name="validUntil" type="date" value="${esc(v.validUntil || '')}" /></div>
          <div class="field" style="justify-content:flex-end">${switchHtml('active', v.active, 'Cupom ativo')}</div>
        </div>`,
      onSubmit: async (form) => {
        const el = form.elements;
        const data = { code: el.code.value.trim().toUpperCase(), type: el.type.value, value: parseMoney(el.value.value), validUntil: el.validUntil.value, active: el.active.checked };
        const errors = {};
        if (!/^[A-Z0-9_-]{3,20}$/.test(data.code)) errors.code = 'Use 3 a 20 letras/números, sem espaços.';
        if (data.type === 'percent' && !(data.value > 0 && data.value <= 100)) errors.value = 'Porcentagem entre 1 e 100.';
        if (data.type === 'fixed' && !(data.value > 0)) errors.value = 'Informe um valor maior que zero.';
        if (data.validUntil && !isValidISODate(data.validUntil)) errors.validUntil = 'Data inválida.';
        if (!showErrors(form, errors)) return false;
        await Api.coupons.save(data, c ? c.id : null);
        toast(c ? 'Cupom atualizado.' : 'Cupom criado.');
        renderCouponsAdmin();
      }
    });
  }

  /* ---------- 8.4 Avaliações ---------- */
  async function renderReviewsAdmin() {
    const reviews = (await Api.list('reviews')).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const pending = reviews.filter((r) => !r.approved).length;
    const rf = admin.reviewFilter;
    const list = reviews.filter((r) => rf === 'all' || (rf === 'pending' ? !r.approved : r.approved));
    const panel = $('#panel-reviews');
    panel.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="star"></i> Depoimentos</h2><p class="card__subtitle muted">${pending ? `${pending} aguardando moderação.` : 'Tudo moderado.'} Apenas publicados aparecem no site.</p></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <div class="seg" id="reviewSeg">${[['all', 'Todos'], ['pending', `Pendentes (${pending})`], ['approved', 'Publicados']].map(([k, l]) => `<button type="button" data-rf="${k}" class="${rf === k ? 'is-active' : ''}">${l}</button>`).join('')}</div>
            <button type="button" class="btn btn--gold btn--sm" id="newReview"><i data-lucide="plus"></i> Adicionar</button>
          </div>
        </div>
        <div class="review-admin">
          ${list.length ? list.map((r) => `
            <article class="review-admin__item${r.approved ? '' : ' is-pending'}">
              <div class="review-admin__head">
                <span class="avatar">${esc(initials(r.name))}</span>
                <div><strong>${esc(r.name)}</strong><small class="muted">${esc(r.service || '')} · ${fmtDate(r.date)}</small></div>
                <span class="stars">${stars(Number(r.rating) || 5)}</span>
              </div>
              <p>“${esc(r.text)}”</p>
              <div class="review-admin__foot">
                ${switchHtml('', r.approved, r.approved ? 'Publicado' : 'Pendente', `data-toggle-review="${esc(r.id)}"`)}
                <div class="actions" style="display:flex;gap:6px">
                  <button type="button" class="icon-action" data-edit-review="${esc(r.id)}" aria-label="Editar depoimento"><i data-lucide="pencil"></i></button>
                  <button type="button" class="icon-action icon-action--danger" data-del-review="${esc(r.id)}" aria-label="Excluir depoimento"><i data-lucide="trash-2"></i></button>
                </div>
              </div>
            </article>`).join('') : '<div class="empty-state">Nenhum depoimento aqui.</div>'}
        </div>
      </div>`;
    refreshIcons();

    $('#reviewSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-rf]'); if (b) { admin.reviewFilter = b.dataset.rf; renderReviewsAdmin(); } });
    $('#newReview').addEventListener('click', () => openReviewAdminForm(null));
    panel.firstElementChild.addEventListener('change', async (e) => {
      const t = e.target.closest('[data-toggle-review]');
      if (!t) return;
      try { await Api.update('reviews', t.dataset.toggleReview, { approved: t.checked }); toast(t.checked ? 'Depoimento publicado no site.' : 'Depoimento ocultado.'); renderReviewsAdmin(); syncSite(); }
      catch (err) { toast(errorMessage(err), 'error'); }
    });
    panel.firstElementChild.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit-review]');
      const del = e.target.closest('[data-del-review]');
      if (edit) openReviewAdminForm(reviews.find((r) => r.id === edit.dataset.editReview));
      if (del) {
        const ok = await confirmDialog({ title: 'Excluir depoimento?', message: 'Esta ação não pode ser desfeita.', confirmText: 'Excluir' });
        if (!ok) return;
        try { await Api.remove('reviews', del.dataset.delReview); toast('Depoimento excluído.'); renderReviewsAdmin(); syncSite(); }
        catch (err) { toast(errorMessage(err), 'error'); }
      }
    });
  }

  function openReviewAdminForm(r) {
    const v = r || { name: '', service: '', rating: 5, text: '', approved: true, date: todayISO() };
    const serviceNames = Array.from(new Set(state.services.map((s) => s.name).concat(v.service ? [v.service] : [])));
    openFormModal({
      title: r ? 'Editar depoimento' : 'Novo depoimento',
      body: `
        <div class="form-grid">
          <div class="field"><label for="rName">Nome da cliente</label><input id="rName" name="name" maxlength="60" value="${esc(v.name)}" /></div>
          <div class="field"><label for="rSvc">Procedimento</label><select id="rSvc" name="service"><option value="">Selecione…</option>${serviceNames.map((n) => `<option ${n === v.service ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="field"><label for="rRating">Nota</label><select id="rRating" name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${Number(v.rating) === n ? 'selected' : ''}>${stars(n)} (${n})</option>`).join('')}</select></div>
          <div class="field"><label for="rDate">Data</label><input id="rDate" name="date" type="date" value="${esc(v.date)}" /></div>
          <div class="field field--full"><label for="rText">Depoimento</label><textarea id="rText" name="text" rows="4" maxlength="400">${esc(v.text)}</textarea></div>
          <div class="field">${switchHtml('approved', v.approved, 'Publicar no site')}</div>
        </div>`,
      onSubmit: async (form) => {
        const el = form.elements;
        const data = { name: el.name.value.trim(), service: el.service.value, rating: Number(el.rating.value), date: el.date.value, text: el.text.value.trim(), approved: el.approved.checked };
        const errors = {};
        if (data.name.length < 2) errors.name = 'Informe o nome.';
        if (!data.service) errors.service = 'Selecione o procedimento.';
        if (!isValidISODate(data.date)) errors.date = 'Data inválida.';
        if (data.text.length < 10) errors.text = 'Mínimo de 10 caracteres.';
        if (!showErrors(form, errors)) return false;
        if (r) await Api.update('reviews', r.id, data); else await Api.create('reviews', data);
        toast(r ? 'Depoimento atualizado.' : 'Depoimento adicionado.');
        renderReviewsAdmin();
        syncSite();
      }
    });
  }

  /* ---------- 8.5 Galeria ---------- */
  async function renderGalleryAdmin() {
    const gallery = await Api.list('gallery');
    const panel = $('#panel-gallery');
    panel.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h2 class="card__title"><i data-lucide="image"></i> Galeria (${gallery.length})</h2><p class="card__subtitle muted">Publique apenas resultados com autorização por escrito da cliente.</p></div>
          <button type="button" class="btn btn--gold btn--sm" id="newPhoto"><i data-lucide="plus"></i> Adicionar foto</button>
        </div>
        <div class="gallery-admin">
          ${gallery.length ? gallery.map((g) => `
            <div class="gallery-admin__item">
              <img src="${esc(safeUrl(g.url))}" alt="${esc(g.caption || '')}" loading="lazy" />
              <span class="badge ${g.category === 'resultados' ? 'badge--popular' : 'badge--neutral'}">${g.category === 'resultados' ? 'Resultado' : 'Ambiente'}</span>
              <div class="gallery-admin__info">
                <span title="${esc(g.caption || '')}">${esc(g.caption || 'Sem legenda')}</span>
                <div style="display:flex;gap:4px">
                  <button type="button" class="icon-action" data-edit-photo="${esc(g.id)}" aria-label="Editar foto"><i data-lucide="pencil"></i></button>
                  <button type="button" class="icon-action icon-action--danger" data-del-photo="${esc(g.id)}" aria-label="Excluir foto"><i data-lucide="trash-2"></i></button>
                </div>
              </div>
            </div>`).join('') : '<div class="empty-state">Nenhuma foto cadastrada.</div>'}
        </div>
      </div>`;
    refreshIcons();

    $('#newPhoto').addEventListener('click', () => openPhotoForm(null));
    panel.firstElementChild.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit-photo]');
      const del = e.target.closest('[data-del-photo]');
      if (edit) openPhotoForm(gallery.find((g) => g.id === edit.dataset.editPhoto));
      if (del) {
        const ok = await confirmDialog({ title: 'Excluir foto?', message: 'A imagem será removida da galeria do site.', confirmText: 'Excluir' });
        if (!ok) return;
        try { await Api.remove('gallery', del.dataset.delPhoto); toast('Foto excluída.'); renderGalleryAdmin(); syncSite(); }
        catch (err) { toast(errorMessage(err), 'error'); }
      }
    });
  }

  function openPhotoForm(g) {
    const v = g || { url: '', category: 'ambiente', caption: '' };
    openFormModal({
      title: g ? 'Editar foto' : 'Adicionar foto',
      body: `
        ${imageField('url', v.url, 'Imagem')}
        <div class="form-grid">
          <div class="field"><label for="gCat">Categoria</label><select id="gCat" name="category"><option value="ambiente" ${v.category === 'ambiente' ? 'selected' : ''}>Ambiente</option><option value="resultados" ${v.category === 'resultados' ? 'selected' : ''}>Resultado autorizado</option></select></div>
          <div class="field"><label for="gCap">Legenda</label><input id="gCap" name="caption" maxlength="80" value="${esc(v.caption)}" placeholder="Ex.: Sala de tratamentos" /></div>
        </div>`,
      onSubmit: async (form) => {
        const el = form.elements;
        const data = { url: el.url.value.trim(), category: el.category.value, caption: el.caption.value.trim() };
        const errors = {};
        if (!data.url) errors.url = 'Informe uma URL ou envie uma imagem.';
        else if (!validImageValue(data.url)) errors.url = 'URL de imagem inválida.';
        if (!['ambiente', 'resultados'].includes(data.category)) errors.category = 'Categoria inválida.';
        if (!showErrors(form, errors)) return false;
        if (g) await Api.update('gallery', g.id, data); else await Api.create('gallery', data);
        toast(g ? 'Foto atualizada.' : 'Foto adicionada à galeria.');
        renderGalleryAdmin();
        syncSite();
      }
    });
  }

  /* ---------- 8.6 Configurações White-Label ---------- */
  const COLOR_PRESETS = {
    'Rosé Nude': { rose: '#D8A79E', roseSoft: '#EEDAD6', gold: '#C5A059', graphite: '#2C2827' },
    'Sálvia': { rose: '#A3B59A', roseSoft: '#DDE6D6', gold: '#B89B5E', graphite: '#2A2D29' },
    'Lavanda': { rose: '#B5A3C8', roseSoft: '#E7DFF0', gold: '#B8975A', graphite: '#2C2733' },
    'Terracota': { rose: '#C98B6B', roseSoft: '#F1DDD0', gold: '#B98A4A', graphite: '#2E2522' }
  };

  async function renderSettingsAdmin() {
    const s = await Api.settings.get();
    const sp = s.specialist || {};
    const c = s.colors || {};
    const panel = $('#panel-settings');
    const colorField = (name, label) => `
      <label class="color-field"><input type="color" name="color_${name}" value="${esc(isHex(c[name]) ? c[name] : '#000000')}" data-color="${name}" /><span>${label}<small data-color-hex="${name}">${esc(c[name] || '')}</small></span></label>`;

    panel.innerHTML = `
      <form class="card" id="settingsForm" novalidate>
        <section class="settings-section">
          <h3><i data-lucide="sparkles"></i> Identidade da marca</h3>
          <p class="muted">Nome, slogan e textos principais da página inicial.</p>
          <div class="form-grid">
            <div class="field"><label for="stName">Nome da clínica</label><input id="stName" name="clinicName" maxlength="40" value="${esc(s.clinicName)}" /></div>
            <div class="field"><label for="stInit">Iniciais do logo</label><input id="stInit" name="logoInitials" maxlength="2" value="${esc(s.logoInitials || '')}" /></div>
            <div class="field field--full"><label for="stTag">Slogan</label><input id="stTag" name="tagline" maxlength="50" value="${esc(s.tagline || '')}" /></div>
            <div class="field field--full"><label for="stHeroT">Título principal (hero)</label><input id="stHeroT" name="heroTitle" maxlength="90" value="${esc(s.heroTitle || '')}" /></div>
            <div class="field field--full"><label for="stHeroS">Subtítulo (hero)</label><textarea id="stHeroS" name="heroSubtitle" rows="2" maxlength="220">${esc(s.heroSubtitle || '')}</textarea></div>
            ${imageField('heroImage', s.heroImage, 'Imagem principal (hero)')}
          </div>
        </section>

        <section class="settings-section">
          <h3><i data-lucide="palette"></i> Cores</h3>
          <p class="muted">A pré-visualização é aplicada na hora; clique em salvar para manter.</p>
          <div class="color-grid">
            ${colorField('roseSoft', 'Rosa claro')}${colorField('rose', 'Rosé principal')}${colorField('gold', 'Dourado (botões)')}${colorField('graphite', 'Grafite (títulos)')}
          </div>
          <div class="presets">${Object.entries(COLOR_PRESETS).map(([n, p]) => `<button type="button" class="preset" data-preset="${esc(n)}"><span class="preset__swatch"><i style="background:${p.roseSoft}"></i><i style="background:${p.rose}"></i><i style="background:${p.gold}"></i><i style="background:${p.graphite}"></i></span>${esc(n)}</button>`).join('')}</div>
        </section>

        <section class="settings-section">
          <h3><i data-lucide="phone"></i> Contato e redes</h3>
          <p class="muted">O WhatsApp recebe os agendamentos. Use DDI + DDD + número (ex.: 5511999999999).</p>
          <div class="form-grid">
            <div class="field"><label for="stWa">WhatsApp de destino</label><input id="stWa" name="whatsapp" inputmode="numeric" value="${esc(s.whatsapp)}" /></div>
            <div class="field"><label for="stPhone">Telefone fixo</label><input id="stPhone" name="phone" value="${esc(s.phone || '')}" /></div>
            <div class="field"><label for="stEmail">E-mail</label><input id="stEmail" name="email" type="email" value="${esc(s.email || '')}" /></div>
            <div class="field"><label for="stInsta">Instagram (sem @)</label><input id="stInsta" name="instagram" value="${esc(s.instagram || '')}" /></div>
            <div class="field field--full"><label for="stAddr">Endereço completo</label><input id="stAddr" name="address" maxlength="160" value="${esc(s.address || '')}" /></div>
            <div class="field field--full"><label for="stMaps">Busca para o Google Maps</label><input id="stMaps" name="mapsQuery" maxlength="160" value="${esc(s.mapsQuery || '')}" placeholder="Endereço ou nome do local no Maps" /></div>
          </div>
        </section>

        <section class="settings-section">
          <h3><i data-lucide="clock"></i> Horários e agenda</h3>
          <p class="muted">Dias fechados ficam bloqueados no calendário do site.</p>
          <div class="hours-editor">
            ${[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const h = s.hours[d];
              return `<div class="hours-editor__row">
                <label class="check"><input type="checkbox" name="open_${d}" ${h ? 'checked' : ''} data-day-toggle="${d}" /> ${WEEKDAYS[d]}</label>
                <div class="hours-editor__times field" style="margin:0" data-day-times="${d}">
                  <input type="time" name="from_${d}" value="${esc(h ? h.open : '09:00')}" aria-label="Abertura ${WEEKDAYS[d]}" ${h ? '' : 'disabled'} />
                  <span>às</span>
                  <input type="time" name="to_${d}" value="${esc(h ? h.close : '18:00')}" aria-label="Fechamento ${WEEKDAYS[d]}" ${h ? '' : 'disabled'} />
                </div>
              </div>`;
            }).join('')}
          </div>
          <div class="form-grid form-grid--3" style="margin-top:16px">
            <div class="field"><label for="stSlot">Intervalo entre horários</label><select id="stSlot" name="slotInterval">${[15, 20, 30, 45, 60].map((n) => `<option value="${n}" ${Number(s.slotInterval) === n ? 'selected' : ''}>${n} min</option>`).join('')}</select></div>
            <div class="field"><label for="stAdv">Antecedência mínima (min)</label><input id="stAdv" name="minAdvanceMinutes" type="number" min="0" max="1440" step="15" value="${esc(s.minAdvanceMinutes ?? 60)}" /></div>
            <div class="field"><label for="stWin">Agenda aberta por (dias)</label><input id="stWin" name="bookingWindowDays" type="number" min="7" max="365" value="${esc(s.bookingWindowDays ?? 60)}" /></div>
          </div>
        </section>

        <section class="settings-section">
          <h3><i data-lucide="award"></i> Sobre e especialista</h3>
          <p class="muted">Conteúdo da seção "Sobre nós".</p>
          <div class="form-grid">
            <div class="field field--full"><label for="stStory">História da clínica</label><textarea id="stStory" name="aboutStory" rows="4" maxlength="800">${esc(s.aboutStory || '')}</textarea></div>
            <div class="field"><label for="stSpName">Nome da especialista</label><input id="stSpName" name="spName" maxlength="60" value="${esc(sp.name || '')}" /></div>
            <div class="field"><label for="stSpRole">Cargo / formação</label><input id="stSpRole" name="spRole" maxlength="70" value="${esc(sp.role || '')}" /></div>
            <div class="field"><label for="stSpReg">Registro profissional</label><input id="stSpReg" name="spRegistry" maxlength="40" value="${esc(sp.registry || '')}" /></div>
            <div class="field"><label for="stSpCert">Certificações (separe por vírgula)</label><input id="stSpCert" name="spCerts" value="${esc((sp.certifications || []).join(', '))}" /></div>
            <div class="field field--full"><label for="stSpBio">Mini bio</label><textarea id="stSpBio" name="spBio" rows="3" maxlength="400">${esc(sp.bio || '')}</textarea></div>
            ${imageField('spPhoto', sp.photo, 'Foto da especialista')}
          </div>
        </section>

        <section class="settings-section">
          <h3><i data-lucide="lock"></i> Segurança</h3>
          <p class="muted">Deixe em branco para manter a senha atual. (MVP: proteção simples no navegador — use autenticação no back-end em produção.)</p>
          <div class="form-grid">
            <div class="field"><label for="stPwd">Nova senha</label><input id="stPwd" name="newPassword" type="password" autocomplete="new-password" /></div>
            <div class="field"><label for="stPwd2">Confirmar nova senha</label><input id="stPwd2" name="confirmPassword" type="password" autocomplete="new-password" /></div>
          </div>
        </section>

        <section class="settings-section">
          <h3><i data-lucide="rotate-ccw"></i> Dados</h3>
          <p class="muted">Backup e restauração da demonstração.</p>
          <div class="danger-zone">
            <p>Exporte todos os dados em JSON (backup ou migração para banco de dados) ou restaure os dados de exemplo.</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button type="button" class="btn btn--ghost btn--sm" id="exportData">Exportar JSON</button>
              <button type="button" class="btn btn--danger btn--sm" id="resetData">Restaurar dados de exemplo</button>
            </div>
          </div>
        </section>

        <div class="settings-actions">
          <button type="button" class="btn btn--ghost" id="discardSettings">Descartar alterações</button>
          <button type="submit" class="btn btn--gold"><i data-lucide="check"></i> Salvar configurações</button>
        </div>
      </form>`;
    refreshIcons();

    const form = $('#settingsForm');
    bindImageInputs(form);

    /* Cores: pré-visualização ao vivo */
    const readColors = () => ({ rose: form.elements.color_rose.value, roseSoft: form.elements.color_roseSoft.value, gold: form.elements.color_gold.value, graphite: form.elements.color_graphite.value });
    const syncColorLabels = () => $$('[data-color-hex]', form).forEach((el) => { el.textContent = form.elements[`color_${el.dataset.colorHex}`].value.toUpperCase(); });
    form.addEventListener('input', (e) => { if (e.target.matches('[data-color]')) { applyColors(readColors()); syncColorLabels(); } });
    $$('[data-preset]', form).forEach((b) => b.addEventListener('click', () => {
      const p = COLOR_PRESETS[b.dataset.preset];
      Object.keys(p).forEach((k) => { form.elements[`color_${k}`].value = p[k]; });
      applyColors(p); syncColorLabels();
      toast(`Paleta "${b.dataset.preset}" aplicada. Salve para manter.`, 'info');
    }));

    /* Liga/desliga dias */
    form.addEventListener('change', (e) => {
      const t = e.target.closest('[data-day-toggle]');
      if (!t) return;
      $$(`[data-day-times="${t.dataset.dayToggle}"] input`, form).forEach((i) => { i.disabled = !t.checked; });
    });

    $('#discardSettings').addEventListener('click', () => { applyColors(s.colors); renderSettingsAdmin(); toast('Alterações descartadas.', 'info'); });

    $('#exportData').addEventListener('click', async () => {
      const data = await Api.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `backup-${(s.clinicName || 'clinica').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${todayISO()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('Backup exportado.');
    });
    $('#resetData').addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Restaurar dados de exemplo?', message: 'Todos os serviços, agendamentos, cupons, avaliações, fotos e configurações atuais serão substituídos. A senha volta para admin123.', confirmText: 'Restaurar' });
      if (!ok) return;
      await Api.reset();
      await renderSite();
      renderSettingsAdmin();
      toast('Dados de exemplo restaurados.');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors(form);
      const el = form.elements;
      const errors = {};
      const wa = digits(el.whatsapp.value);
      const whatsapp = wa.length === 10 || wa.length === 11 ? '55' + wa : wa;
      const instagram = el.instagram.value.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/.*$/, '');
      const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => {
        if (!el[`open_${d}`].checked) return null;
        const open = el[`from_${d}`].value; const close = el[`to_${d}`].value;
        if (!isValidTime(open) || !isValidTime(close) || toMin(close) <= toMin(open)) errors[`from_${d}`] = `${WEEKDAYS[d]}: horário de fechamento deve ser após a abertura.`;
        return { open, close };
      });

      if (el.clinicName.value.trim().length < 2) errors.clinicName = 'Informe o nome da clínica.';
      if (whatsapp.length < 12 || whatsapp.length > 13) errors.whatsapp = 'Use DDI + DDD + número (12 ou 13 dígitos).';
      if (el.email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(el.email.value.trim())) errors.email = 'E-mail inválido.';
      if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) errors.instagram = 'Usuário do Instagram inválido.';
      if (!el.address.value.trim()) errors.address = 'Informe o endereço.';
      if (!hours.some(Boolean)) errors.from_1 = 'Deixe pelo menos um dia aberto.';
      const adv = Number(el.minAdvanceMinutes.value); const win = Number(el.bookingWindowDays.value);
      if (!(adv >= 0 && adv <= 1440)) errors.minAdvanceMinutes = 'Entre 0 e 1440.';
      if (!(win >= 7 && win <= 365)) errors.bookingWindowDays = 'Entre 7 e 365.';
      if (!validImageValue(el.heroImage.value)) errors.heroImage = 'URL inválida.';
      if (!validImageValue(el.spPhoto.value)) errors.spPhoto = 'URL inválida.';
      const colors = readColors();
      const pwd = el.newPassword.value;
      if (pwd && pwd.length < 6) errors.newPassword = 'Mínimo de 6 caracteres.';
      if (pwd && pwd !== el.confirmPassword.value) errors.confirmPassword = 'As senhas não conferem.';
      if (!showErrors(form, errors)) { toast('Revise os campos destacados.', 'error'); return; }

      const patch = {
        clinicName: el.clinicName.value.trim(),
        logoInitials: el.logoInitials.value.trim().toUpperCase() || el.clinicName.value.trim()[0].toUpperCase(),
        tagline: el.tagline.value.trim(),
        heroTitle: el.heroTitle.value.trim(),
        heroSubtitle: el.heroSubtitle.value.trim(),
        heroImage: el.heroImage.value.trim() || s.heroImage,
        whatsapp, phone: el.phone.value.trim(), email: el.email.value.trim(), instagram: instagram || 'suaclinica',
        address: el.address.value.trim(), mapsQuery: el.mapsQuery.value.trim(),
        hours, slotInterval: Number(el.slotInterval.value), minAdvanceMinutes: adv, bookingWindowDays: win,
        aboutStory: el.aboutStory.value.trim(),
        specialist: {
          name: el.spName.value.trim(), role: el.spRole.value.trim(), registry: el.spRegistry.value.trim(),
          bio: el.spBio.value.trim(), photo: el.spPhoto.value.trim() || sp.photo,
          certifications: el.spCerts.value.split(',').map((x) => x.trim()).filter(Boolean)
        },
        colors
      };
      if (pwd && !Api.auth.remote) patch.adminPassword = pwd;
      try {
        if (pwd && Api.auth.remote) await Api.auth.changePassword(pwd);
        const saved = await Api.settings.update(patch);
        state.settings = saved;
        applyBranding(saved);
        toast('Configurações salvas! O site já foi atualizado.');
        renderSettingsAdmin();
        syncSite();
      } catch (err) { toast(errorMessage(err), 'error'); }
    });
  }

  /* ======================================================================
     9. INICIALIZAÇÃO
     ====================================================================== */
  async function init() {
    try {
      await Api.init();
      /* Link de agendamento para clientes (agendar.html → index.html?agendar=1) */
      if (new URLSearchParams(location.search).has('agendar')) {
        document.body.classList.add('booking-only');
        $('#siteHeader').classList.add('is-scrolled');
      }
      initHeader();
      initSiteInteractions();
      initBooking();
      initReviewForm();
      initAdmin();
      await renderSite();
      /* Link de mensagem com procedimento: ?servico=svc-botox já deixa selecionado */
      const svcParam = new URLSearchParams(location.search).get('servico');
      if (svcParam) setTimeout(() => preselectService(svcParam), 300);
      /* Vindo da página de agenda (index.html#admin) já logada: abre o painel */
      if (location.hash === '#admin') {
        history.replaceState(null, '', location.pathname);
        if (session.get(AUTH_KEY) === '1') showAdmin(); else $('#openAdminBtn').click();
      }
      /* Caso o Lucide termine de carregar depois */
      window.addEventListener('load', refreshIcons);
    } catch (e) {
      console.warn('Falha na inicialização:', e);
      toast('Erro ao iniciar a aplicação.', 'error');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
