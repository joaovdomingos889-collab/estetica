/* ==========================================================================
   services/api.js — Camada de dados (MVP com localStorage)
   --------------------------------------------------------------------------
   Toda leitura/escrita do app passa por aqui e retorna Promises, imitando um
   back-end HTTP. Para migrar para SQL Server / PostgreSQL basta reescrever os
   métodos de `repo` com fetch() para sua API REST — o app.js não muda.

   Sugestão de tabelas relacionais equivalentes:
     settings(id, json)                       services(id, name, category, ...)
     coupons(id, code UNIQUE, type, value...) appointments(id, service_id FK, ...)
     blocks(id, date, all_day, start, end)    reviews(id, ...)  gallery(id, ...)
   ========================================================================== */
(function (global) {
  'use strict';

  const DB_VERSION = 1;
  const PREFIX = 'clinica_estetica_v' + DB_VERSION + ':';
  const COLLECTIONS = ['services', 'coupons', 'appointments', 'blocks', 'reviews', 'gallery'];

  /** Categorias de serviço (chave → rótulo) */
  const CATEGORIES = {
    facial: 'Faciais',
    corporal: 'Corporais',
    sobrancelhas: 'Sobrancelhas & Cílios',
    depilacao: 'Depilação'
  };

  /** Status possíveis de um agendamento */
  const STATUSES = {
    pendente: 'Pendente',
    confirmado: 'Confirmado',
    concluido: 'Concluído',
    cancelado: 'Cancelado'
  };

  /* ------------------------------------------------------------------ */
  /* Utilitários de data/hora (sempre no fuso local)                     */
  /* ------------------------------------------------------------------ */
  const pad = (n) => String(n).padStart(2, '0');
  const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISODate = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
  const todayISO = () => toISODate(new Date());
  const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
  const fromMin = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  const isValidISODate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toISODate(parseISODate(s)) === s;
  const isValidTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const uid = (prefix = '') => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const round2 = (n) => Math.round(n * 100) / 100;

  /** Erro de domínio com mensagem amigável (exibida nos toasts) */
  class ApiError extends Error {
    constructor(message, field) { super(message); this.name = 'ApiError'; this.field = field || null; }
  }

  /* ------------------------------------------------------------------ */
  /* Armazenamento (localStorage com fallback em memória)                */
  /* ------------------------------------------------------------------ */
  const memory = {};
  const storage = {
    read(key) {
      try {
        const raw = global.localStorage.getItem(PREFIX + key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return key in memory ? clone(memory[key]) : null;
      }
    },
    write(key, value) {
      memory[key] = clone(value);
      try {
        global.localStorage.setItem(PREFIX + key, JSON.stringify(value));
      } catch (e) {
        if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
          throw new ApiError('Armazenamento do navegador cheio. Use URLs de imagem em vez de upload ou remova imagens antigas.');
        }
        /* Modo privado/bloqueado: segue apenas em memória */
      }
    },
    remove(key) {
      delete memory[key];
      try { global.localStorage.removeItem(PREFIX + key); } catch (e) { /* ignora */ }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Dados iniciais (seed)                                               */
  /* ------------------------------------------------------------------ */
  const IMG = (id, w = 900) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=80`;

  function buildSeed() {
    const today = new Date();
    const d = (offset) => toISODate(addDays(today, offset));
    const nextOpen = (offset) => { /* próximo dia útil (seg–sex) a partir do offset */
      let date = addDays(today, offset);
      while (date.getDay() === 0 || date.getDay() === 6) date = addDays(date, 1);
      return toISODate(date);
    };
    const inOneYear = d(365);

    const settings = {
      clinicName: 'Essenza Estética',
      logoInitials: 'E',
      tagline: 'Estética & Bem-estar',
      heroTitle: 'Sua beleza, cuidada com ciência e delicadeza',
      heroSubtitle: 'Protocolos faciais e corporais personalizados, em um espaço pensado para você desacelerar e se sentir bem na própria pele.',
      heroImage: IMG('1570172619644-dfd03ed5d881', 1920),
      whatsapp: '5511999999999',
      phone: '(11) 3456-7890',
      email: 'contato@essenzaestetica.com.br',
      address: 'Rua Oscar Freire, 1200 — Jardins, São Paulo - SP, 01426-001',
      mapsQuery: 'Rua Oscar Freire, 1200, São Paulo - SP',
      instagram: 'suaclinica',
      aboutStory: 'Nascemos em 2016 do desejo de unir conhecimento técnico e acolhimento. Cada atendimento começa com uma conversa: entendemos sua rotina, sua pele e seus objetivos antes de indicar qualquer protocolo. Hoje somos referência em estética integrativa, com uma equipe em constante atualização e um ambiente pensado para que você se sinta em casa.',
      specialist: {
        name: 'Dra. Helena Moraes',
        role: 'Biomédica Esteta · Fundadora',
        registry: 'CRBM 12345',
        photo: IMG('1559839734-2b71ea197ec2', 900),
        bio: 'Mais de 10 anos de experiência em estética avançada, com foco em tratamentos faciais, saúde da pele e protocolos corporais não invasivos.',
        certifications: ['Pós-graduação em Estética Avançada', 'Especialista em Laser', 'Microagulhamento', 'Drenagem Método Leduc']
      },
      /* 0 = domingo … 6 = sábado. null = fechado */
      hours: [
        null,
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '20:00' },
        { open: '09:00', close: '20:00' },
        { open: '09:00', close: '14:00' }
      ],
      slotInterval: 30,          /* minutos entre horários exibidos */
      minAdvanceMinutes: 60,     /* antecedência mínima para agendar no mesmo dia */
      bookingWindowDays: 60,     /* até quantos dias à frente aceita agendamentos */
      colors: { rose: '#D8A79E', roseSoft: '#EEDAD6', gold: '#C5A059', graphite: '#2C2827' },
      adminPassword: 'admin123'
    };

    const services = [
      { id: 'svc-limpeza', name: 'Limpeza de Pele Profunda', category: 'facial', duration: 90, price: 180, oldPrice: null, badge: 'popular', featured: true, active: true,
        description: 'Higienização, esfoliação, extração e máscara calmante para uma pele limpa, uniforme e luminosa.', image: IMG('1570172619644-dfd03ed5d881') },
      { id: 'svc-peeling', name: 'Peeling Revitalizante', category: 'facial', duration: 60, price: 220, oldPrice: null, badge: '', featured: false, active: true,
        description: 'Renovação celular com ácidos selecionados para suavizar manchas, linhas finas e textura irregular.', image: IMG('1616394584738-fc6e612e71b9') },
      { id: 'svc-hidratacao', name: 'Hidratação Facial Intensiva', category: 'facial', duration: 50, price: 160, oldPrice: null, badge: '', featured: false, active: true,
        description: 'Ácido hialurônico e ativos nutritivos que devolvem viço, elasticidade e conforto à pele.', image: IMG('1512290923902-8a9f81dc236c') },
      { id: 'svc-massagem', name: 'Massagem Relaxante', category: 'corporal', duration: 60, price: 150, oldPrice: null, badge: '', featured: true, active: true,
        description: 'Manobras suaves com óleos aromáticos que aliviam tensões, melhoram o sono e renovam a energia.', image: IMG('1544161515-4ab6ce6db874') },
      { id: 'svc-drenagem', name: 'Drenagem Linfática', category: 'corporal', duration: 60, price: 140, oldPrice: null, badge: 'popular', featured: false, active: true,
        description: 'Técnica manual que estimula a circulação, reduz o inchaço e promove sensação de leveza.', image: IMG('1600334089648-b0d9d3028eb2') },
      { id: 'svc-modeladora', name: 'Massagem Modeladora Corporal', category: 'corporal', duration: 60, price: 160, oldPrice: 190, badge: 'promo', featured: false, active: true,
        description: 'Movimentos vigorosos que ajudam a contornar o corpo, ativar a circulação e reduzir medidas.', image: IMG('1515377905703-c4788e51af15') },
      { id: 'svc-sobrancelhas', name: 'Design de Sobrancelhas', category: 'sobrancelhas', duration: 40, price: 60, oldPrice: null, badge: 'popular', featured: true, active: true,
        description: 'Mapeamento facial e modelagem personalizada para valorizar seu olhar com naturalidade.', image: IMG('1487412947147-5cebf100ffc2') },
      { id: 'svc-lash', name: 'Lash Lifting', category: 'sobrancelhas', duration: 60, price: 140, oldPrice: null, badge: '', featured: false, active: true,
        description: 'Curvatura e nutrição dos cílios naturais, com efeito de máscara por até 8 semanas.', image: IMG('1522337360788-8b13dee7a37e') },
      { id: 'svc-laser', name: 'Depilação a Laser (área pequena)', category: 'depilacao', duration: 30, price: 199, oldPrice: 249, badge: 'promo', featured: false, active: true,
        description: 'Tecnologia de alta precisão para redução progressiva dos pelos, com conforto e segurança.', image: IMG('1596178060671-7a80dc8059ea') },
      { id: 'svc-cera', name: 'Depilação com Cera (pernas completas)', category: 'depilacao', duration: 45, price: 90, oldPrice: null, badge: '', featured: false, active: true,
        description: 'Cera hipoalergênica e pós-depilatório calmante para uma pele lisa e sem irritações.', image: IMG('1540555700478-4be289fbecef') }
    ];

    const coupons = [
      { id: 'cp-1', code: 'BEMVINDA10', type: 'percent', value: 10, validUntil: inOneYear, active: true },
      { id: 'cp-2', code: 'PRIMEIRAVEZ', type: 'fixed', value: 25, validUntil: inOneYear, active: true },
      { id: 'cp-3', code: 'VERAO15', type: 'percent', value: 15, validUntil: inOneYear, active: false }
    ];

    const svc = (id) => services.find((s) => s.id === id);
    const mkAppt = (o) => {
      const s = svc(o.serviceId);
      return {
        id: uid('ag-'), clientName: o.clientName, phone: o.phone, serviceId: s.id, serviceName: s.name,
        date: o.date, time: o.time, duration: s.duration, price: s.price, coupon: o.coupon || '',
        discount: o.discount || 0, finalPrice: round2(s.price - (o.discount || 0)), status: o.status,
        createdAt: new Date().toISOString(), notes: ''
      };
    };
    const appointments = [
      mkAppt({ clientName: 'Mariana Souza', phone: '11987654321', serviceId: 'svc-limpeza', date: nextOpen(1), time: '10:00', status: 'confirmado' }),
      mkAppt({ clientName: 'Camila Rocha', phone: '11976543210', serviceId: 'svc-sobrancelhas', date: nextOpen(1), time: '14:00', status: 'pendente', coupon: 'BEMVINDA10', discount: 6 }),
      mkAppt({ clientName: 'Juliana Prado', phone: '11965432109', serviceId: 'svc-drenagem', date: nextOpen(2), time: '09:30', status: 'pendente' }),
      mkAppt({ clientName: 'Fernanda Lima', phone: '11954321098', serviceId: 'svc-massagem', date: nextOpen(3), time: '16:00', status: 'confirmado' }),
      mkAppt({ clientName: 'Beatriz Alves', phone: '11943210987', serviceId: 'svc-peeling', date: d(-2), time: '11:00', status: 'concluido' }),
      mkAppt({ clientName: 'Larissa Mendes', phone: '11932109876', serviceId: 'svc-laser', date: d(-5), time: '15:30', status: 'concluido', coupon: 'PRIMEIRAVEZ', discount: 25 }),
      mkAppt({ clientName: 'Patrícia Gomes', phone: '11921098765', serviceId: 'svc-cera', date: d(-1), time: '10:30', status: 'cancelado' })
    ];

    const blocks = [
      { id: 'bl-1', date: nextOpen(4), allDay: false, start: '12:00', end: '13:30', reason: 'Treinamento da equipe' }
    ];

    const reviews = [
      { id: 'rv-1', name: 'Mariana S.', rating: 5, service: 'Limpeza de Pele Profunda', text: 'Atendimento impecável! Minha pele nunca ficou tão limpa e luminosa. O ambiente é lindo e super acolhedor.', approved: true, date: d(-20) },
      { id: 'rv-2', name: 'Camila R.', rating: 5, service: 'Design de Sobrancelhas', text: 'A Dra. Helena entendeu exatamente o que eu queria. Ficou natural e harmonioso, já marquei o retorno!', approved: true, date: d(-15) },
      { id: 'rv-3', name: 'Fernanda L.', rating: 5, service: 'Drenagem Linfática', text: 'Saio de cada sessão me sentindo mais leve. Profissionais atenciosas e muito cuidadosas.', approved: true, date: d(-12) },
      { id: 'rv-4', name: 'Juliana P.', rating: 5, service: 'Massagem Relaxante', text: 'Uma hora de puro relaxamento. Música, aroma, toque... tudo pensado nos detalhes.', approved: true, date: d(-9) },
      { id: 'rv-5', name: 'Beatriz A.', rating: 5, service: 'Peeling Revitalizante', text: 'As manchinhas do meu rosto clarearam muito já na segunda sessão. Recomendo de olhos fechados!', approved: true, date: d(-6) },
      { id: 'rv-6', name: 'Larissa M.', rating: 5, service: 'Depilação a Laser (área pequena)', text: 'Quase não senti dor e o resultado já aparece. Equipe muito profissional e biossegurança nota 10.', approved: true, date: d(-3) },
      { id: 'rv-7', name: 'Renata C.', rating: 5, service: 'Lash Lifting', text: 'Amei o resultado! Cílios curvadinhos sem precisar de rímel.', approved: false, date: d(-1) }
    ];

    const gallery = [
      { id: 'gl-1', url: IMG('1552693673-1bf958298935'), category: 'ambiente', caption: 'Recepção acolhedora' },
      { id: 'gl-2', url: IMG('1560750588-73207b1ef5b8'), category: 'ambiente', caption: 'Sala de tratamentos' },
      { id: 'gl-3', url: IMG('1600334089648-b0d9d3028eb2'), category: 'ambiente', caption: 'Espaço de massagem' },
      { id: 'gl-4', url: IMG('1540555700478-4be289fbecef'), category: 'ambiente', caption: 'Ambiente relaxante' },
      { id: 'gl-5', url: IMG('1570172619644-dfd03ed5d881'), category: 'resultados', caption: 'Limpeza de pele — pele renovada' },
      { id: 'gl-6', url: IMG('1487412947147-5cebf100ffc2'), category: 'resultados', caption: 'Design de sobrancelhas' },
      { id: 'gl-7', url: IMG('1616394584738-fc6e612e71b9'), category: 'resultados', caption: 'Peeling — textura uniforme' },
      { id: 'gl-8', url: IMG('1522337360788-8b13dee7a37e'), category: 'resultados', caption: 'Lash lifting' }
    ];

    return { settings, services, coupons, appointments, blocks, reviews, gallery };
  }

  /* ------------------------------------------------------------------ */
  /* Repositório genérico (troque por fetch() na integração com back-end) */
  /* ------------------------------------------------------------------ */
  const repo = {
    all(col) { return storage.read(col) || []; },
    save(col, rows) { storage.write(col, rows); },
    settings() { return storage.read('settings'); },
    saveSettings(s) { storage.write('settings', s); }
  };

  function ensureSeed() {
    if (!storage.read('settings')) {
      const seed = buildSeed();
      storage.write('settings', seed.settings);
      COLLECTIONS.forEach((c) => storage.write(c, seed[c]));
    }
    /* Garante coleções ausentes (ex.: versão anterior) */
    COLLECTIONS.forEach((c) => { if (!Array.isArray(storage.read(c))) storage.write(c, []); });
  }

  const respond = (v) => Promise.resolve(clone(v));
  const fail = (msg, field) => Promise.reject(new ApiError(msg, field));

  /* ------------------------------------------------------------------ */
  /* Regras de agenda (funções puras — reaproveitáveis no back-end)      */
  /* ------------------------------------------------------------------ */
  const schedule = {
    dayHours(settings, iso) {
      const h = settings.hours[parseISODate(iso).getDay()];
      return h && isValidTime(h.open) && isValidTime(h.close) && toMin(h.close) > toMin(h.open) ? h : null;
    },
    isDayBlocked(blocks, iso) { return blocks.some((b) => b.date === iso && b.allDay); },
    isDayOpen(settings, blocks, iso) { return !!schedule.dayHours(settings, iso) && !schedule.isDayBlocked(blocks, iso); },
    inWindow(settings, iso) {
      const t = todayISO();
      const max = toISODate(addDays(new Date(), settings.bookingWindowDays || 60));
      return iso >= t && iso <= max;
    },
    /** Gera a grade de horários do dia, marcando os indisponíveis e o motivo */
    buildSlots({ settings, blocks, appointments, iso, duration, ignoreId = null, now = new Date() }) {
      if (!schedule.isDayOpen(settings, blocks, iso)) return [];
      const h = schedule.dayHours(settings, iso);
      const open = toMin(h.open);
      const close = toMin(h.close);
      const step = Math.max(10, Number(settings.slotInterval) || 30);
      const dur = Math.max(10, Number(duration) || step);
      const busy = appointments
        .filter((a) => a.date === iso && a.status !== 'cancelado' && a.id !== ignoreId)
        .map((a) => [toMin(a.time), toMin(a.time) + Number(a.duration || 0)]);
      const blocked = blocks
        .filter((b) => b.date === iso && !b.allDay)
        .map((b) => [toMin(b.start), toMin(b.end)]);
      const isToday = iso === toISODate(now);
      const minStart = now.getHours() * 60 + now.getMinutes() + (Number(settings.minAdvanceMinutes) || 0);
      const overlaps = (s, e) => ([a, b]) => s < b && e > a;
      const slots = [];
      for (let t = open; t + dur <= close; t += step) {
        const end = t + dur;
        let reason = '';
        if (isToday && t < minStart) reason = 'past';
        else if (busy.some(overlaps(t, end))) reason = 'booked';
        else if (blocked.some(overlaps(t, end))) reason = 'blocked';
        slots.push({ time: fromMin(t), available: !reason, reason });
      }
      return slots;
    }
  };

  /** Calcula o desconto de um cupom sobre um valor */
  function computeCoupon(coupon, price) {
    const raw = coupon.type === 'percent' ? (price * Number(coupon.value)) / 100 : Number(coupon.value);
    const discount = round2(Math.min(Math.max(raw, 0), price));
    return { discount, finalPrice: round2(price - discount) };
  }

  function findValidCoupon(code) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return { error: 'Informe o código do cupom.' };
    const coupon = repo.all('coupons').find((c) => c.code === normalized);
    if (!coupon) return { error: 'Cupom não encontrado.' };
    if (!coupon.active) return { error: 'Este cupom não está ativo.' };
    if (coupon.validUntil && coupon.validUntil < todayISO()) return { error: 'Este cupom expirou.' };
    return { coupon };
  }

  /* ------------------------------------------------------------------ */
  /* API pública                                                         */
  /* ------------------------------------------------------------------ */
  const Api = {
    CATEGORIES, STATUSES, ApiError, schedule,
    utils: { toISODate, parseISODate, addDays, todayISO, toMin, fromMin, isValidISODate, isValidTime, uid, round2 },

    init() { ensureSeed(); return respond(true); },

    /* ---------- Configurações ---------- */
    settings: {
      get() { return respond(repo.settings()); },
      update(patch) {
        const merged = Object.assign({}, repo.settings(), clone(patch));
        repo.saveSettings(merged);
        return respond(merged);
      },
      checkPassword(pwd) { return respond(String(pwd) === String(repo.settings().adminPassword || 'admin123')); }
    },

    /* ---------- CRUD genérico ---------- */
    list(col) {
      if (!COLLECTIONS.includes(col)) return fail('Coleção inválida.');
      return respond(repo.all(col));
    },
    get(col, id) { return respond(repo.all(col).find((r) => r.id === id) || null); },
    create(col, data) {
      try {
        const rows = repo.all(col);
        const row = Object.assign({ id: uid(col.slice(0, 2) + '-') }, clone(data));
        rows.push(row);
        repo.save(col, rows);
        return respond(row);
      } catch (e) { return Promise.reject(e); }
    },
    update(col, id, patch) {
      try {
        const rows = repo.all(col);
        const i = rows.findIndex((r) => r.id === id);
        if (i < 0) return fail('Registro não encontrado.');
        rows[i] = Object.assign({}, rows[i], clone(patch), { id });
        repo.save(col, rows);
        return respond(rows[i]);
      } catch (e) { return Promise.reject(e); }
    },
    remove(col, id) {
      const rows = repo.all(col);
      const next = rows.filter((r) => r.id !== id);
      if (next.length === rows.length) return fail('Registro não encontrado.');
      repo.save(col, next);
      return respond(true);
    },

    /* ---------- Cupons ---------- */
    coupons: {
      validate(code, price) {
        const { coupon, error } = findValidCoupon(code);
        if (error) return fail(error, 'coupon');
        return respond(Object.assign({ code: coupon.code, type: coupon.type, value: coupon.value }, computeCoupon(coupon, Number(price) || 0)));
      },
      save(data, id) {
        const code = String(data.code || '').trim().toUpperCase();
        const dup = repo.all('coupons').some((c) => c.code === code && c.id !== id);
        if (dup) return fail('Já existe um cupom com este código.', 'code');
        const payload = Object.assign({}, data, { code });
        return id ? Api.update('coupons', id, payload) : Api.create('coupons', payload);
      }
    },

    /* ---------- Agendamento ---------- */
    booking: {
      /** Horários do dia para um serviço */
      getSlots(iso, serviceId) {
        const settings = repo.settings();
        const service = repo.all('services').find((s) => s.id === serviceId);
        if (!isValidISODate(iso) || !schedule.inWindow(settings, iso)) return respond([]);
        return respond(schedule.buildSlots({
          settings, iso,
          blocks: repo.all('blocks'),
          appointments: repo.all('appointments'),
          duration: service ? service.duration : settings.slotInterval
        }));
      },
      /** Mapa { 'YYYY-MM-DD': 'open' | 'closed' | 'full' | 'out' } para um mês */
      getMonthAvailability(year, month, serviceId) {
        const settings = repo.settings();
        const blocks = repo.all('blocks');
        const appointments = repo.all('appointments');
        const service = repo.all('services').find((s) => s.id === serviceId);
        const days = new Date(year, month + 1, 0).getDate();
        const map = {};
        for (let day = 1; day <= days; day++) {
          const iso = toISODate(new Date(year, month, day));
          if (!schedule.inWindow(settings, iso)) { map[iso] = 'out'; continue; }
          if (!schedule.isDayOpen(settings, blocks, iso)) { map[iso] = 'closed'; continue; }
          const slots = schedule.buildSlots({ settings, blocks, appointments, iso, duration: service ? service.duration : settings.slotInterval });
          map[iso] = slots.some((s) => s.available) ? 'open' : 'full';
        }
        return respond(map);
      },
      /** Cria o agendamento revalidando tudo (como faria o servidor) */
      create(input) {
        try {
          const settings = repo.settings();
          const name = String(input.clientName || '').trim();
          const phone = String(input.phone || '').replace(/\D/g, '');
          if (name.length < 3) return fail('Informe seu nome completo.', 'clientName');
          if (phone.length < 10 || phone.length > 11) return fail('Telefone inválido. Use DDD + número.', 'phone');
          const service = repo.all('services').find((s) => s.id === input.serviceId && s.active);
          if (!service) return fail('Selecione um serviço disponível.', 'serviceId');
          if (!isValidISODate(input.date) || !schedule.inWindow(settings, input.date)) return fail('Escolha uma data válida.', 'date');
          const slots = schedule.buildSlots({
            settings, iso: input.date, blocks: repo.all('blocks'),
            appointments: repo.all('appointments'), duration: service.duration
          });
          const slot = slots.find((s) => s.time === input.time);
          if (!slot || !slot.available) return fail('Este horário acabou de ficar indisponível. Escolha outro.', 'time');

          let coupon = '';
          let discount = 0;
          if (input.coupon) {
            const { coupon: c, error } = findValidCoupon(input.coupon);
            if (error) return fail(error, 'coupon');
            coupon = c.code;
            discount = computeCoupon(c, service.price).discount;
          }

          const appt = {
            id: uid('ag-'), clientName: name, phone, serviceId: service.id, serviceName: service.name,
            date: input.date, time: input.time, duration: service.duration, price: service.price,
            coupon, discount, finalPrice: round2(service.price - discount),
            status: 'pendente', createdAt: new Date().toISOString(), notes: ''
          };
          const rows = repo.all('appointments');
          rows.push(appt);
          repo.save('appointments', rows);
          return respond(appt);
        } catch (e) { return Promise.reject(e); }
      }
    },

    /* ---------- Manutenção ---------- */
    exportAll() {
      const data = { exportedAt: new Date().toISOString(), version: DB_VERSION, settings: repo.settings() };
      COLLECTIONS.forEach((c) => { data[c] = repo.all(c); });
      return respond(data);
    },
    reset() {
      storage.remove('settings');
      COLLECTIONS.forEach((c) => storage.remove(c));
      ensureSeed();
      return respond(true);
    }
  };

  global.Api = Api;
})(window);
