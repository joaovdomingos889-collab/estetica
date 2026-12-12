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
  const { toISODate, parseISODate, addDays, todayISO, isValidISODate, isValidTime, toMin } = Api.utils;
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
    serviceFilter: 'all', galleryFilter: 'all', galleryItems: [], lightboxIndex: 0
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

  function renderServices() {
    const list = activeServices().filter((s) => state.serviceFilter === 'all' || s.category === state.serviceFilter);
    $('#servicesGrid').innerHTML = list.length ? list.map((s, i) => `
      <article class="service-card" style="animation-delay:${Math.min(i, 8) * 0.06}s">
        <div class="service-card__media">
          <img src="${esc(safeUrl(s.image))}" alt="${esc(s.name)}" loading="lazy" />
          <span class="service-card__cat">${esc(CATEGORIES[s.category] || s.category)}</span>
          ${badgeHtml(s, 'badge--float')}
        </div>
        <div class="service-card__body">
          <h3 class="service-card__title">${esc(s.name)}</h3>
          <p class="service-card__desc">${esc(s.description)}</p>
          <div class="service-card__meta">
            <span class="service-card__duration"><i data-lucide="clock"></i> ${esc(s.duration)} min</span>
            ${priceHtml(s)}
          </div>
          <button type="button" class="btn btn--outline btn--block" data-book="${esc(s.id)}">
            <i data-lucide="calendar-check"></i> Agendar este serviço
          </button>
        </div>
      </article>`).join('')
      : `<div class="empty-state"><i data-lucide="sparkles"></i><p>Nenhum procedimento nesta categoria no momento.</p></div>`;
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
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 20);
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
    /* Filtro da galeria */
    $('#galleryFilters').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.galleryFilter = chip.dataset.filter;
      renderGallery();
    });
    /* "Agendar este serviço" (cards e destaques) */
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-book]');
      if (!btn) return;
      e.preventDefault();
      preselectService(btn.dataset.book);
    });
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
      if (!pwd) { showErrors(form, { password: 'Digite a senha.' }); return; }
      const ok = await Api.settings.checkPassword(pwd);
      if (!ok) { showErrors(form, { password: 'Senha incorreta.' }); toast('Senha incorreta.', 'error'); return; }
      session.set(AUTH_KEY, '1');
      closeModal($('#loginModal'));
      showAdmin();
      toast('Bem-vinda ao painel!');
    });

    $$('.admin__link[data-panel]').forEach((btn) => btn.addEventListener('click', () => switchPanel(btn.dataset.panel)));
    $('#adminMenuBtn').addEventListener('click', () => toggleAdminSidebar(true));
    $('#adminOverlay').addEventListener('click', () => toggleAdminSidebar(false));
    $('#adminViewSite').addEventListener('click', hideAdmin);
    $('#adminLogout').addEventListener('click', () => { session.del(AUTH_KEY); hideAdmin(); toast('Sessão encerrada.', 'info'); });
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
    const renderers = { dashboard: renderDashboard, services: renderServicesAdmin, coupons: renderCouponsAdmin, reviews: renderReviewsAdmin, gallery: renderGalleryAdmin, settings: renderSettingsAdmin };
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

  /* ---------- 8.1 Dashboard & Agenda ---------- */
  async function renderDashboard() {
    const [appts, blocks] = await Promise.all([Api.list('appointments'), Api.list('blocks')]);
    const today = todayISO();
    const monthPrefix = today.slice(0, 7);
    const active = appts.filter((a) => a.status !== 'cancelado');
    const todayCount = active.filter((a) => a.date === today).length;
    const upcoming = active.filter((a) => a.date >= today && a.status !== 'concluido');
    const forecast = upcoming.reduce((s, a) => s + Number(a.finalPrice || 0), 0);
    const doneMonth = appts.filter((a) => a.status === 'concluido' && a.date.startsWith(monthPrefix)).reduce((s, a) => s + Number(a.finalPrice || 0), 0);
    const pending = appts.filter((a) => a.status === 'pendente').length;
    const f = admin.filter;

    const panel = $('#panel-dashboard');
    panel.innerHTML = `
      <div class="stats">
        ${statCard('calendar', todayCount, 'Atendimentos hoje')}
        ${statCard('clock', pending, 'Aguardando confirmação')}
        ${statCard('trending-up', money(forecast), 'Receita prevista (próximos)')}
        ${statCard('wallet', money(doneMonth), 'Realizado no mês')}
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
          active: el.active.checked, featured: el.featured.checked, image: el.image.value.trim()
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
      if (pwd) patch.adminPassword = pwd;
      try {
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
      initHeader();
      initSiteInteractions();
      initBooking();
      initReviewForm();
      initAdmin();
      await renderSite();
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
