/* ==========================================================================
   agenda.js — Agenda de atendimentos (somente administração)
   Mostra dia, horário, serviço e cliente de cada agendamento, por dia ou semana,
   e permite criar, editar, mudar status e excluir agendamentos.
   Usa a mesma senha e a mesma sessão do painel administrativo (index.html).
   ========================================================================== */
(function () {
  'use strict';

  const Api = window.ClinicApi || window.Api;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const { toISODate, parseISODate, addDays, todayISO, isValidISODate, toMin, fromMin } = Api.utils;
  const STATUSES = Api.STATUSES;
  const AUTH_KEY = 'clinica_admin_auth';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v) || 0);
  const fmtPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d; };
  const waLink = (phone, text) => `https://wa.me/55${String(phone).replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
  const icons = () => { if (window.lucide) window.lucide.createIcons(); };
  const session = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* ignora */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) { /* ignora */ } }
  };
  const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const statusCls = { pendente: 'warning', confirmado: 'info', concluido: 'success', cancelado: 'danger' };

  /* Embutida no painel (index.html) ou página própria (agenda.html) */
  const EMBED = !document.getElementById('agLogin');
  let bound = false;

  const st = { settings: null, services: [], appts: [], blocks: [], clients: [], date: todayISO(), view: 'day', service: '', editing: null };

  /* ---------------- Toast ---------------- */
  function toast(message, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast toast--${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = `<span class="toast__icon" aria-hidden="true">${type === 'error' ? '✕' : '✓'}</span><span>${esc(message)}</span>`;
    ($('#agToasts') || $('#toasts')).appendChild(el);
    setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 300); }, type === 'error' ? 5000 : 3200);
  }

  /* ---------------- Modal ---------------- */
  function openModal() { const m = $('#agModal'); m.classList.add('is-open'); m.setAttribute('aria-hidden', 'false'); document.body.classList.add('is-locked'); setTimeout(() => $('#agfService').focus(), 50); }
  function closeModal() {
    const m = $('#agModal');
    if (!m.classList.contains('is-open')) return;
    m.classList.remove('is-open'); m.setAttribute('aria-hidden', 'true');
    const admin = document.getElementById('admin');
    if (!admin || admin.hidden) document.body.classList.remove('is-locked'); /* no painel, a rolagem continua travada */
  }
  document.addEventListener('click', (e) => { if (e.target.closest('#agModal [data-close]')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  /* ---------------- Erros de formulário ---------------- */
  function setError(form, name, msg) {
    const wrap = form.elements[name] && form.elements[name].closest('.field');
    if (!wrap) return;
    wrap.classList.add('has-error');
    let small = $('.field-error', wrap);
    if (!small) { small = document.createElement('small'); small.className = 'field-error'; wrap.appendChild(small); }
    small.textContent = msg;
  }
  function clearErrors(form) { $$('.has-error', form).forEach((w) => w.classList.remove('has-error')); $$('.field-error', form).forEach((s) => { s.textContent = ''; }); }

  /* ---------------- Dados ---------------- */
  async function load() {
    const [settings, services, appts, blocks, clients] = await Promise.all([Api.settings.get(), Api.list('services'), Api.list('appointments'), Api.list('blocks'), Api.list('clients')]);
    Object.assign(st, { settings, services, appts, blocks, clients });
  }
  const serviceById = (id) => st.services.find((s) => s.id === id);
  const apptsOn = (iso) => st.appts
    .filter((a) => a.date === iso && (!st.service || a.serviceId === st.service))
    .sort((a, b) => a.time.localeCompare(b.time));
  const endTime = (a) => fromMin(toMin(a.time) + Number(a.duration || 0));
  const dayHours = (iso) => (st.settings.hours || [])[parseISODate(iso).getDay()] || null;
  const weekStart = (iso) => { const d = parseISODate(iso); const dow = (d.getDay() + 6) % 7; return addDays(d, -dow); }; /* segunda */

  /* ---------------- Branding ---------------- */
  function applyBranding() {
    const s = st.settings;
    document.title = `Agenda | ${s.clinicName}`;
    $$('[data-bind="clinicName"]').forEach((el) => { el.textContent = s.clinicName; });
    $$('[data-bind="logoInitials"]').forEach((el) => { el.textContent = (s.logoInitials || s.clinicName[0]).slice(0, 2); });
    const c = s.colors || {}, root = document.documentElement.style, hex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');
    if (hex(c.rose)) root.setProperty('--rose', c.rose);
    if (hex(c.roseSoft)) root.setProperty('--rose-soft', c.roseSoft);
    if (hex(c.gold)) root.setProperty('--gold', c.gold);
    if (hex(c.graphite)) root.setProperty('--graphite', c.graphite);
  }

  /* ---------------- Render ---------------- */
  function render() {
    $('#agDate').value = st.date;
    $$('#agView button').forEach((b) => { const on = b.dataset.view === st.view; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on)); });
    const d = parseISODate(st.date);
    let days;
    if (st.view === 'day') {
      days = [st.date];
      $('#agTitle').textContent = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    } else {
      const ws = weekStart(st.date);
      days = Array.from({ length: 7 }, (_, i) => toISODate(addDays(ws, i)));
      const we = addDays(ws, 6);
      $('#agTitle').textContent = `${ws.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })} – ${we.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })}`;
    }
    renderSummary(days);
    $('#agBoard').innerHTML = st.view === 'day' ? renderDay(st.date) : renderWeek(days);
    icons();
  }

  function renderSummary(days) {
    const list = days.flatMap(apptsOn);
    const active = list.filter((a) => a.status !== 'cancelado');
    const count = (k) => list.filter((a) => a.status === k).length;
    const total = active.reduce((s, a) => s + Number(a.finalPrice || 0), 0);
    const label = st.view === 'day' ? 'no dia' : 'na semana';
    $('#agSummary').innerHTML = `
      <div><span>Atendimentos ${label}</span><strong>${active.length}</strong></div>
      <div><span>Pendentes</span><strong>${count('pendente')}</strong></div>
      <div><span>Confirmados</span><strong>${count('confirmado')}</strong></div>
      <div><span>Concluídos</span><strong>${count('concluido')}</strong></div>
      <div><span>Valor previsto ${label}</span><strong>${money(total)}</strong></div>`;
  }

  function apptCard(a, compact) {
    const svc = serviceById(a.serviceId);
    return `
      <article class="ag-appt ag-appt--${esc(a.status)}" data-id="${esc(a.id)}" tabindex="0" aria-label="${esc(`${a.time} ${a.serviceName} com ${a.clientName}`)}">
        <div class="ag-appt__time"><strong>${esc(a.time)}</strong><span>${esc(endTime(a))}</span></div>
        <div class="ag-appt__info">
          <h3 class="ag-appt__service">${esc(a.serviceName || (svc && svc.name) || 'Serviço')}</h3>
          <p class="ag-appt__client"><i data-lucide="user"></i> ${esc(a.clientName)}${compact ? '' : ` · <a href="${esc(waLink(a.phone, `Olá, ${a.clientName.split(' ')[0]}! Aqui é da ${st.settings.clinicName}. Sobre seu horário de ${a.serviceName} em ${a.date.split('-').reverse().join('/')} às ${a.time}…`))}" target="_blank" rel="noopener" class="ag-wa" data-stop><i data-lucide="message-circle"></i> ${esc(fmtPhone(a.phone))}</a>`}</p>
          ${!compact && a.notes ? `<p class="ag-appt__notes"><i data-lucide="sticky-note"></i> ${esc(a.notes)}</p>` : ''}
          <div class="ag-appt__meta">
            <span class="badge badge--${statusCls[a.status] || 'neutral'}">${esc(STATUSES[a.status] || a.status)}</span>
            <span class="ag-appt__price">${money(a.finalPrice)}</span>
            ${compact ? '' : `<span class="muted">${esc(a.duration)} min</span>`}
          </div>
        </div>
        ${compact ? '' : `
        <div class="ag-appt__actions" data-stop>
          <label class="sr-only" for="st-${esc(a.id)}">Status</label>
          <select id="st-${esc(a.id)}" data-status="${esc(a.id)}">${Object.entries(STATUSES).map(([k, l]) => `<option value="${k}" ${a.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button type="button" class="icon-btn icon-btn--sm" data-edit="${esc(a.id)}" aria-label="Editar"><i data-lucide="pencil"></i></button>
        </div>`}
      </article>`;
  }

  function renderDay(iso) {
    const h = dayHours(iso);
    const list = apptsOn(iso);
    const dayBlocks = st.blocks.filter((b) => b.date === iso);
    if (dayBlocks.some((b) => b.allDay)) {
      return `<div class="ag-closed"><i data-lucide="ban"></i><p>Dia bloqueado${dayBlocks[0].reason ? `: ${esc(dayBlocks[0].reason)}` : ''}.</p>${list.length ? list.map((a) => apptCard(a)).join('') : ''}</div>`;
    }
    if (!h) {
      return `<div class="ag-closed"><i data-lucide="moon"></i><p>A clínica não abre neste dia.</p>${list.map((a) => apptCard(a)).join('')}</div>`;
    }
    /* Linha do tempo: cada intervalo mostra o agendamento que começa nele ou um "livre" clicável */
    const step = Math.max(10, Number(st.settings.slotInterval) || 30);
    const open = toMin(h.open), close = toMin(h.close);
    const rows = [];
    const placed = new Set();
    const now = new Date();
    const nowMin = iso === todayISO() ? now.getHours() * 60 + now.getMinutes() : -1;
    for (let t = open; t < close; t += step) {
      const slotEnd = t + step;
      const starting = list.filter((a) => !placed.has(a.id) && toMin(a.time) >= t && toMin(a.time) < slotEnd);
      starting.forEach((a) => placed.add(a.id));
      const covering = list.some((a) => a.status !== 'cancelado' && toMin(a.time) < t && toMin(a.time) + Number(a.duration || 0) > t);
      const blocked = dayBlocks.find((b) => !b.allDay && toMin(b.start) < slotEnd && toMin(b.end) > t);
      const isNow = nowMin >= t && nowMin < slotEnd;
      let content;
      if (starting.length) content = starting.map((a) => apptCard(a)).join('');
      else if (blocked) content = `<div class="ag-slot ag-slot--blocked"><i data-lucide="ban"></i> Bloqueado${blocked.reason ? ` · ${esc(blocked.reason)}` : ''}</div>`;
      else if (covering) content = '<div class="ag-slot ag-slot--busy">em atendimento</div>';
      else if (nowMin > slotEnd) content = '<div class="ag-slot ag-slot--past"></div>';
      else content = `<button type="button" class="ag-slot ag-slot--free" data-new-time="${fromMin(t)}"><i data-lucide="plus"></i> Livre · agendar ${fromMin(t)}</button>`;
      rows.push(`<div class="ag-row${isNow ? ' is-now' : ''}"><span class="ag-row__time">${fromMin(t)}</span><div class="ag-row__content">${content}</div></div>`);
    }
    /* Agendamentos fora do expediente (ex.: criados antes de mudar o horário) */
    const outside = list.filter((a) => !placed.has(a.id));
    return `<div class="ag-day">${rows.join('')}</div>${outside.length ? `<h3 class="ag-subtitle">Fora do horário de funcionamento</h3>${outside.map((a) => apptCard(a)).join('')}` : ''}`;
  }

  function renderWeek(days) {
    return `<div class="ag-week">${days.map((iso) => {
      const d = parseISODate(iso);
      const list = apptsOn(iso);
      const closed = !dayHours(iso) || st.blocks.some((b) => b.date === iso && b.allDay);
      return `
        <section class="ag-week__day${iso === todayISO() ? ' is-today' : ''}${closed ? ' is-closed' : ''}">
          <button type="button" class="ag-week__head" data-goto="${iso}">
            <span>${WEEKDAYS[d.getDay()]}</span><strong>${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}</strong>
            <small>${list.filter((a) => a.status !== 'cancelado').length} atend.</small>
          </button>
          <div class="ag-week__list">
            ${list.length ? list.map((a) => apptCard(a, true)).join('') : `<p class="ag-week__empty">${closed ? 'Fechado' : 'Sem agendamentos'}</p>`}
          </div>
        </section>`;
    }).join('')}</div>`;
  }

  /* ---------------- Formulário ---------------- */
  async function fillTimes(keepTime) {
    const form = $('#agForm');
    const iso = form.elements.date.value, sid = form.elements.serviceId.value;
    const sel = form.elements.time;
    if (!isValidISODate(iso) || !sid) { sel.innerHTML = '<option value="">Escolha o dia e o serviço</option>'; return; }
    const svc = serviceById(sid);
    /* Calcula livres ignorando o próprio agendamento (edição) e sem bloquear horários passados */
    const slots = Api.schedule.buildSlots({
      settings: st.settings, blocks: st.blocks, appointments: st.appts, iso,
      duration: svc ? svc.duration : st.settings.slotInterval, ignoreId: st.editing ? st.editing.id : null, now: new Date(2000, 0, 1)
    });
    const opts = slots.map((s) => `<option value="${s.time}" ${s.available ? '' : 'disabled'}>${s.time}${s.available ? '' : s.reason === 'booked' ? ' · ocupado' : ' · bloqueado'}</option>`);
    if (keepTime && !slots.some((s) => s.time === keepTime)) opts.unshift(`<option value="${keepTime}">${keepTime} · fora da grade</option>`);
    sel.innerHTML = opts.length ? `<option value="">Selecione</option>${opts.join('')}` : '<option value="">Sem horários neste dia</option>';
    if (keepTime) sel.value = keepTime;
    $('#agFormHint').textContent = svc ? `${svc.name}: ${svc.duration} min · ${money(svc.price)}` : '';
  }

  function openForm(appt, preset = {}) {
    st.editing = appt || null;
    const form = $('#agForm');
    form.reset(); clearErrors(form);
    $('#agModalTitle').textContent = appt ? 'Editar / remarcar agendamento' : 'Novo agendamento';
    $('#agClients').innerHTML = st.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map((c) => `<option value="${esc(c.name)}">${esc(fmtPhone(c.phone))}</option>`).join('');
    $('#agDelete').hidden = !appt;
    const actives = st.services.filter((s) => s.active || (appt && s.id === appt.serviceId));
    form.elements.serviceId.innerHTML = `<option value="">Selecione o procedimento</option>${actives.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} · ${s.duration} min</option>`).join('')}`;
    form.elements.status.innerHTML = Object.entries(STATUSES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
    const v = appt || { serviceId: st.service || '', date: preset.date || st.date, time: preset.time || '', clientName: preset.clientName || '', phone: preset.phone || '', status: 'confirmado', notes: '' };
    form.elements.serviceId.value = v.serviceId;
    form.elements.date.value = v.date;
    form.elements.clientName.value = v.clientName;
    form.elements.phone.value = v.phone ? fmtPhone(v.phone) : '';
    form.elements.status.value = v.status;
    form.elements.notes.value = v.notes || '';
    fillTimes(v.time);
    openModal();
  }

  async function onSubmit(e) {
    e.preventDefault();
    const form = e.target, el = form.elements;
    clearErrors(form);
    const data = {
      serviceId: el.serviceId.value, date: el.date.value, time: el.time.value,
      clientName: el.clientName.value.trim(), phone: el.phone.value.replace(/\D/g, ''), status: el.status.value, notes: el.notes.value.trim()
    };
    const errors = {};
    if (!data.serviceId) errors.serviceId = 'Selecione o procedimento.';
    if (!isValidISODate(data.date)) errors.date = 'Informe o dia.';
    if (!data.time) errors.time = 'Selecione o horário.';
    if (data.clientName.length < 3) errors.clientName = 'Informe o nome da cliente.';
    if (data.phone.length < 10 || data.phone.length > 11) errors.phone = 'Use DDD + número.';
    if (Object.keys(errors).length) { Object.entries(errors).forEach(([k, m]) => setError(form, k, m)); return; }
    const svc = serviceById(data.serviceId);
    const btn = $('#agSave'); btn.disabled = true;
    try {
      if (st.editing) {
        const a = st.editing;
        const moved = a.date !== data.date || a.time !== data.time;
        /* Remarcação: valida que o novo horário está livre; o antigo é liberado */
        await Api.booking.reschedule(a.id, { date: data.date, time: data.time, serviceId: svc.id });
        await Api.update('appointments', a.id, { clientName: data.clientName, phone: data.phone, status: data.status, notes: data.notes });
        toast(moved ? `Remarcado para ${data.date.split('-').reverse().join('/')} às ${data.time}. O horário antigo ficou livre.` : 'Agendamento atualizado.');
      } else {
        await Api.create('appointments', {
          clientName: data.clientName, phone: data.phone, serviceId: svc.id, serviceName: svc.name,
          date: data.date, time: data.time, duration: svc.duration, price: svc.price, coupon: '', discount: 0,
          finalPrice: svc.price, status: data.status, createdAt: new Date().toISOString(), notes: data.notes, origin: 'admin'
        });
        await Api.clients.upsert({ name: data.clientName, phone: data.phone, source: 'admin', lastBooking: data.date }).catch(() => {});
        toast('Agendamento criado.');
      }
      closeModal();
      st.date = data.date;
      await load(); render();
    } catch (err) {
      if (err && err.field) setError(form, err.field, err.message);
      toast((err && err.message) || 'Não foi possível salvar.', 'error');
      if (err && err.field === 'time') fillTimes();
    }
    finally { btn.disabled = false; }
  }

  /* ---------------- Eventos ---------------- */
  function bind() {
    const move = (n) => { st.date = toISODate(addDays(parseISODate(st.date), st.view === 'day' ? n : n * 7)); render(); };
    $('#agPrev').addEventListener('click', () => move(-1));
    $('#agNext').addEventListener('click', () => move(1));
    $('#agToday').addEventListener('click', () => { st.date = todayISO(); render(); });
    $('#agDate').addEventListener('change', (e) => { if (isValidISODate(e.target.value)) { st.date = e.target.value; render(); } });
    $('#agView').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) { st.view = b.dataset.view; render(); } });
    $('#agService').addEventListener('change', (e) => { st.service = e.target.value; render(); });
    $('#agNew').addEventListener('click', () => openForm(null));
    $('#agForm').addEventListener('submit', onSubmit);
    $('#agfService').addEventListener('change', () => fillTimes($('#agfTime').value));
    $('#agfDate').addEventListener('change', () => fillTimes());
    $('#agfName').addEventListener('change', (e) => {
      const c = st.clients.find((x) => x.name.toLowerCase() === e.target.value.trim().toLowerCase());
      if (c && !$('#agfPhone').value) $('#agfPhone').value = fmtPhone(c.phone);
    });
    $('#agfPhone').addEventListener('input', (e) => { e.target.value = fmtPhone(e.target.value.replace(/\D/g, '').slice(0, 11)); });
    $('#agDelete').addEventListener('click', async () => {
      const a = st.editing;
      if (!a || !window.confirm(`Excluir o agendamento de ${a.clientName} (${a.serviceName}, ${a.time})?`)) return;
      try { await Api.remove('appointments', a.id); toast('Agendamento excluído.'); closeModal(); await load(); render(); }
      catch (err) { toast(err.message, 'error'); }
    });
    if ($('#agLogout')) $('#agLogout').addEventListener('click', async () => { session.del(AUTH_KEY); await Api.auth.logout(); location.href = 'index.html'; });

    const board = $('#agBoard');
    board.addEventListener('change', async (e) => {
      const sel = e.target.closest('[data-status]');
      if (!sel) return;
      try { await Api.update('appointments', sel.dataset.status, { status: sel.value }); toast(`Status: ${STATUSES[sel.value]}.`); await load(); render(); }
      catch (err) { toast(err.message, 'error'); }
    });
    board.addEventListener('click', (e) => {
      if (e.target.closest('a[data-stop]')) return;
      const edit = e.target.closest('[data-edit]');
      if (edit) { openForm(st.appts.find((a) => a.id === edit.dataset.edit)); return; }
      if (e.target.closest('[data-stop]')) return;
      const free = e.target.closest('[data-new-time]');
      if (free) { openForm(null, { date: st.date, time: free.dataset.newTime }); return; }
      const go = e.target.closest('[data-goto]');
      if (go) { st.date = go.dataset.goto; st.view = 'day'; render(); return; }
      const card = e.target.closest('.ag-appt');
      if (card) openForm(st.appts.find((a) => a.id === card.dataset.id));
    });
    board.addEventListener('keydown', (e) => {
      const card = e.target.closest('.ag-appt');
      if (card && e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openForm(st.appts.find((a) => a.id === card.dataset.id)); }
    });
    /* Atualiza se outra aba (ex.: o site) criar um agendamento */
    window.addEventListener('storage', async () => { await load(); render(); });
    /* Modo online: busca novos agendamentos das clientes a cada 60 s (e ao voltar para a aba) */
    const pull = async () => {
      if (!isVisible() || $('#agModal').classList.contains('is-open')) return;
      const before = st.appts.length;
      try { await Api.refresh(); await load(); render(); if (st.appts.length > before) toast(`${st.appts.length - before} novo(s) agendamento(s)!`); } catch (e) { /* tenta de novo depois */ }
    };
    if (Api.auth.remote) {
      setInterval(pull, 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
    }
  }

  const isVisible = () => (EMBED
    ? !$('#admin').hidden && $('#panel-agenda').classList.contains('is-active')
    : !$('#agApp').hidden);
  const fillServiceFilter = () => {
    $('#agService').innerHTML = `<option value="">Todos os serviços</option>${st.services.map((s) => `<option value="${esc(s.id)}" ${st.service === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}`;
  };

  /** Usado pelo painel: abre a agenda na aba. opts = { date, view, newForClientId } */
  window.AgendaPanel = {
    async mount(opts = {}) {
      if (!bound) { bind(); bound = true; }
      await load();
      fillServiceFilter();
      if (opts.date && isValidISODate(opts.date)) { st.date = opts.date; st.view = 'day'; }
      if (opts.view) st.view = opts.view;
      render();
      if (opts.newForClientId) {
        const c = st.clients.find((x) => x.id === opts.newForClientId);
        openForm(null, c ? { clientName: c.name, phone: c.phone } : {});
      }
    }
  };

  async function showApp() {
    $('#agLogin').hidden = true;
    $('#agApp').hidden = false;
    fillServiceFilter();
    const p = new URLSearchParams(location.search);
    if (isValidISODate(p.get('data') || '')) st.date = p.get('data');
    if (p.get('ver') === 'semana') st.view = 'week';
    render();
    if (p.get('nova')) {
      const c = st.clients.find((x) => x.id === p.get('cliente'));
      openForm(null, c ? { clientName: c.name, phone: c.phone } : {});
      history.replaceState(null, '', location.pathname);
    }
  }

  async function init() {
    await Api.init();
    await load();
    applyBranding();
    bind(); bound = true;
    if (Api.auth.isAdmin()) { showApp(); }
    else {
      $('#agLogin').hidden = false;
      if (Api.auth.remote) $('#agEmailField').hidden = false;
      icons();
      $('#agPwd').focus();
      $('#agLoginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        clearErrors(e.target);
        try {
          if (await Api.settings.checkPassword($('#agPwd').value, $('#agEmail').value)) { session.set(AUTH_KEY, '1'); await load(); applyBranding(); showApp(); }
          else { setError(e.target, 'password', Api.auth.remote ? 'E-mail ou senha incorretos.' : 'Senha incorreta.'); $('#agPwd').select(); }
        } catch (err) { setError(e.target, err.field || 'password', err.message); }
      });
    }
  }

  if (!EMBED) document.addEventListener('DOMContentLoaded', () => { init().catch((e) => { console.error(e); toast('Erro ao carregar a agenda.', 'error'); }); });
})();
