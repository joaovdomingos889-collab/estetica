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

  const DB_VERSION = 2;
  /* Modo online: preencha services/config.js com os dados do Supabase */
  const CFG = global.CLINIC_CONFIG || {};
  const REMOTE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && global.supabase && global.supabase.createClient);
  const sb = REMOTE ? global.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, storageKey: 'clinica-auth' } }) : null;
  let isAdmin = false;
  const PREFIX = REMOTE ? 'clinica_online_v1:' : 'clinica_estetica_v' + DB_VERSION + ':';
  const COLLECTIONS = ['services', 'coupons', 'appointments', 'blocks', 'reviews', 'gallery', 'expenses', 'clients'];

  /** Categorias de serviço (chave → rótulo) */
  const CATEGORIES = {
    facial: 'Faciais',
    injetaveis: 'Injetáveis',
    corporal: 'Corporais',
    depilacao: 'Depilação',
    especiais: 'Íntimo & Pós-operatório'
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
      clinicName: 'Estética Meu Realce',
      logoInitials: 'MR',
      tagline: 'Beleza · Saúde · Bem-estar',
      heroTitle: 'Procedimentos estéticos para cuidar de você',
      heroSubtitle: 'Protocolos de tratamentos personalizados, faciais, corporais e injetáveis, com Cristiana Santos, esteticista e cosmetóloga pós-graduada em Injetáveis Estéticos.',
      heroImage: IMG('1570172619644-dfd03ed5d881', 1920),
      whatsapp: '5511999999999',
      phone: '(11) 3456-7890',
      email: 'contato@meurealce.com.br',
      address: 'Endereço da clínica (atualize em Configurações)',
      mapsQuery: 'São Paulo - SP',
      instagram: 'esteticameurealce',
      aboutStory: 'A Estética Meu Realce nasceu para realçar a beleza natural de cada pessoa com segurança, técnica e acolhimento. Cada atendimento começa com uma avaliação individual: entendemos sua rotina, sua pele e seus objetivos antes de indicar qualquer protocolo. Aqui, beleza, saúde e bem-estar caminham juntos em tratamentos personalizados para o seu momento.',
      specialist: {
        name: 'Cristiana Santos',
        role: 'Esteticista e Cosmetóloga · Fundadora',
        registry: 'Pós-graduada em Injetáveis Estéticos',
        photo: 'img/cristiana.jpg',
        bio: 'Esteticista e cosmetóloga, pós-graduada em Injetáveis Estéticos. Desenvolve protocolos de tratamento personalizados, faciais, corporais e injetáveis, para realçar o que cada cliente tem de mais bonito.',
        certifications: ['Esteticista e Cosmetóloga', 'Pós-graduação em Injetáveis Estéticos', 'Protocolos personalizados', 'Toxina Botulínica', 'Bioestimuladores de Colágeno', 'Fios de PDO']
      },
      /* 0 = domingo … 6 = sábado. null = fechado */
      hours: [
        null,
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '19:00' },
        { open: '09:00', close: '14:00' }
      ],
      slotInterval: 30,          /* minutos entre horários exibidos */
      minAdvanceMinutes: 60,     /* antecedência mínima para agendar no mesmo dia */
      bookingWindowDays: 60,     /* até quantos dias à frente aceita agendamentos */
      publicUrl: 'https://joaovdomingos889-collab.github.io/estetica/',
      colors: { rose: '#D9B98A', roseSoft: '#F3E6D2', gold: '#B8862F', graphite: '#2C2827' },
      adminPassword: 'admin123'
    };

    /* Procedimentos da Estética Meu Realce.
       Preços e durações são valores iniciais: ajuste no painel (Serviços & Preços). */
    const S = (id, name, category, duration, price, image, description, details, benefits, sessions, extra = {}) =>
      Object.assign({ id, name, category, duration, price, oldPrice: null, badge: '', featured: false, active: true,
        image: IMG(image), description, details, benefits, sessions }, extra);

    const services = [
      S('svc-limpeza', 'Limpeza de Pele', 'facial', 90, 150, '1570172619644-dfd03ed5d881',
        'Higienização profunda, esfoliação, extração e máscara calmante para uma pele limpa e luminosa.',
        'A limpeza de pele remove impurezas, cravos e células mortas que obstruem os poros. O protocolo inclui higienização, esfoliação, emoliência, extração manual cuidadosa, alta frequência e máscara específica para o seu tipo de pele.',
        ['Desobstrui os poros e reduz cravos', 'Melhora a textura e o viço', 'Potencializa a ação de cosméticos', 'Previne acne e oleosidade excessiva'],
        'Recomendado a cada 30 a 45 dias', { badge: 'popular', featured: true }),
      S('svc-microagulhamento', 'Microagulhamento', 'facial', 60, 280, '1616394584738-fc6e612e71b9',
        'Estimula a produção natural de colágeno para tratar cicatrizes, poros dilatados e linhas finas.',
        'Com microagulhas estéreis, são criados microcanais controlados na pele que ativam o processo natural de regeneração e a produção de colágeno e elastina. Pode ser associado a ativos específicos (drug delivery) para potencializar os resultados.',
        ['Suaviza cicatrizes de acne', 'Reduz poros dilatados e linhas finas', 'Uniformiza o tom da pele', 'Melhora firmeza e elasticidade'],
        'Em média 3 a 6 sessões, com intervalo de 30 dias'),
      S('svc-peeling', 'Peelings Faciais', 'facial', 50, 200, '1512290923902-8a9f81dc236c',
        'Renovação celular com ácidos selecionados para clarear manchas e suavizar a textura da pele.',
        'Os peelings químicos promovem uma esfoliação controlada das camadas superficiais da pele. O ácido e a concentração são escolhidos após avaliação, de acordo com o seu tipo de pele e o objetivo do tratamento.',
        ['Clareia manchas e melasma', 'Suaviza linhas finas', 'Controla a oleosidade e a acne', 'Devolve luminosidade à pele'],
        'Em média 4 a 6 sessões, com intervalo de 15 a 30 dias'),
      S('svc-botox', 'Toxina Botulínica (Botox)', 'injetaveis', 40, 900, '1487412947147-5cebf100ffc2',
        'Suaviza rugas de expressão na testa, entre as sobrancelhas e ao redor dos olhos, com resultado natural.',
        'A toxina botulínica relaxa temporariamente a musculatura responsável pelas rugas dinâmicas. Aplicada com técnica precisa, preserva a expressão natural do rosto e previne o aprofundamento das linhas.',
        ['Suaviza rugas da testa e "pés de galinha"', 'Previne novas linhas de expressão', 'Resultado natural e sem cortes', 'Procedimento rápido'],
        'Duração média de 4 a 6 meses', { badge: 'popular', featured: true }),
      S('svc-bioestimuladores', 'Bioestimuladores de Colágeno', 'injetaveis', 60, 1500, '1487412947147-5cebf100ffc2',
        'Estimulam o colágeno para devolver firmeza, sustentação e qualidade à pele de forma gradual.',
        'Os bioestimuladores são substâncias injetáveis que induzem o organismo a produzir o próprio colágeno. Os resultados aparecem de forma progressiva e natural, melhorando a flacidez e a qualidade da pele do rosto e do corpo.',
        ['Melhora a flacidez', 'Devolve firmeza e sustentação', 'Resultado gradual e natural', 'Efeito duradouro'],
        'Em média 2 a 3 sessões, com intervalo de 30 a 60 dias'),
      S('svc-labial', 'Preenchimento Labial', 'injetaveis', 60, 1200, '1522337360788-8b13dee7a37e',
        'Ácido hialurônico para dar volume, contorno e hidratação aos lábios, respeitando a sua harmonia.',
        'O preenchimento labial com ácido hialurônico define o contorno, corrige assimetrias e devolve volume e hidratação aos lábios. A quantidade e a técnica são planejadas para um resultado harmônico com o seu rosto.',
        ['Define o contorno dos lábios', 'Corrige assimetrias', 'Volume na medida certa', 'Hidratação profunda'],
        'Duração média de 8 a 12 meses', { featured: true }),
      S('svc-pdo', 'Fios de PDO', 'injetaveis', 60, 1400, '1552693673-1bf958298935',
        'Fios absorvíveis que promovem efeito lifting e estimulam colágeno, sem cirurgia.',
        'Os fios de PDO (polidioxanona) são inseridos na pele com agulhas finas e absorvidos naturalmente pelo organismo. Eles promovem sustentação imediata e estimulam a produção de colágeno ao longo dos meses seguintes.',
        ['Efeito lifting sem cirurgia', 'Melhora a flacidez facial', 'Estimula o colágeno', 'Fios absorvíveis e seguros'],
        'Resultados duram em média de 12 a 18 meses'),
      S('svc-skinbooster', 'Skinbooster', 'injetaveis', 45, 900, '1560750588-73207b1ef5b8',
        'Hidratação profunda com ácido hialurônico para uma pele viçosa, macia e com brilho saudável.',
        'O skinbooster é a aplicação de microdoses de ácido hialurônico na pele, promovendo hidratação de dentro para fora. Melhora a textura, as linhas finas e a luminosidade, sem alterar os volumes do rosto.',
        ['Hidratação intensa e duradoura', 'Pele mais viçosa e luminosa', 'Suaviza linhas finas', 'Melhora a textura'],
        'Em média 2 a 3 sessões, com intervalo de 30 dias'),
      S('svc-clareamento-intimo', 'Clareamento Íntimo', 'especiais', 45, 250, '1540555700478-4be289fbecef',
        'Uniformiza o tom de virilha, axilas e região íntima com ativos clareadores seguros.',
        'Protocolo com peelings e ativos clareadores específicos para regiões sensíveis, como virilha, axilas e região íntima. Tratamento seguro, feito com total discrição e conforto.',
        ['Uniformiza o tom da pele', 'Reduz manchas escuras', 'Ativos seguros para áreas sensíveis', 'Atendimento discreto'],
        'Em média 4 a 6 sessões, com intervalo de 15 dias'),
      S('svc-laser', 'Depilação a Laser', 'depilacao', 30, 150, '1596178060671-7a80dc8059ea',
        'Redução progressiva e duradoura dos pelos, com conforto e segurança.',
        'A depilação a laser atua na raiz do pelo, reduzindo o crescimento a cada sessão. Previne pelos encravados e foliculite, deixando a pele lisa por muito mais tempo. Valor por área pequena.',
        ['Redução duradoura dos pelos', 'Fim dos pelos encravados', 'Pele lisa por mais tempo', 'Sessões rápidas'],
        'Em média 8 a 10 sessões, com intervalo de 30 a 45 dias'),
      S('svc-cera', 'Depilação com Cera', 'depilacao', 45, 80, '1515377905703-c4788e51af15',
        'Cera de qualidade e pós-depilatório calmante para uma pele lisa e sem irritações.',
        'Depilação com cera quente ou fria, de acordo com a área e a sensibilidade da pele, seguida de produtos calmantes. Valor de referência para pernas completas; consulte outras áreas.',
        ['Remove os pelos pela raiz', 'Pele lisa por semanas', 'Pós-depilatório calmante', 'Pelos mais finos com o tempo'],
        'Manutenção a cada 3 a 4 semanas'),
      S('svc-massagem', 'Massagem Relaxante', 'corporal', 60, 150, '1544161515-4ab6ce6db874',
        'Manobras suaves com óleos aromáticos que aliviam tensões e renovam a energia.',
        'Uma pausa para corpo e mente: movimentos lentos e envolventes, com óleos aromáticos, que reduzem o estresse, aliviam dores musculares e melhoram a qualidade do sono.',
        ['Alivia tensões musculares', 'Reduz o estresse e a ansiedade', 'Melhora a qualidade do sono', 'Sensação de bem-estar'],
        'Sessões avulsas ou em pacotes'),
      S('svc-drenagem', 'Drenagem Linfática', 'corporal', 60, 140, '1600334089648-b0d9d3028eb2',
        'Técnica manual que estimula a circulação, reduz o inchaço e promove sensação de leveza.',
        'Manobras suaves e rítmicas que estimulam o sistema linfático a eliminar líquidos e toxinas retidos. Indicada para retenção de líquidos, inchaço e como complemento de tratamentos corporais.',
        ['Reduz o inchaço e a retenção de líquidos', 'Melhora a circulação', 'Sensação de leveza', 'Auxilia no combate à celulite'],
        'Ideal 1 a 2 vezes por semana', { badge: 'popular' }),
      S('svc-pos-operatorio', 'Pré e Pós-Operatório', 'especiais', 60, 180, '1600334089648-b0d9d3028eb2',
        'Prepara o corpo para a cirurgia e acelera a recuperação, reduzindo edemas e fibroses.',
        'Protocolo indicado para quem vai passar ou passou por cirurgias plásticas. No pré-operatório, prepara os tecidos; no pós, reduz edemas, previne fibroses e acelera a recuperação, com drenagem linfática e recursos específicos.',
        ['Acelera a recuperação', 'Reduz inchaço e hematomas', 'Previne fibroses', 'Melhora o resultado da cirurgia'],
        'Número de sessões conforme orientação médica'),
      S('svc-enzimas', 'Aplicação de Enzimas', 'injetaveis', 40, 350, '1515377905703-c4788e51af15',
        'Enzimas aplicadas na gordura localizada e na flacidez para ajudar a remodelar o contorno corporal.',
        'A aplicação de enzimas utiliza substâncias que auxiliam na quebra da gordura localizada e na melhora da flacidez e da celulite. É um tratamento minimamente invasivo, indicado após avaliação individual.',
        ['Reduz gordura localizada', 'Auxilia no contorno corporal', 'Melhora a celulite', 'Minimamente invasivo'],
        'Em média 4 a 6 sessões, com intervalo de 15 dias'),
      S('svc-peim', 'Secagem de Vasinhos (PEIM)', 'corporal', 45, 250, '1540555700478-4be289fbecef',
        'Eliminação dos vasinhos das pernas com aplicação de solução esclerosante.',
        'O PEIM (Procedimento Estético Injetável para Microvasos) consiste na aplicação de uma solução que faz os vasinhos secarem e serem absorvidos pelo organismo, deixando as pernas mais uniformes e bonitas.',
        ['Elimina vasinhos aparentes', 'Pernas mais uniformes', 'Procedimento rápido', 'Retorno imediato à rotina'],
        'Em média 3 a 5 sessões, conforme avaliação'),
      S('svc-gluteo', 'Glúteo Maxx', 'corporal', 60, 200, '1544161515-4ab6ce6db874',
        'Protocolo para levantar, firmar e dar mais volume aos glúteos, sem cirurgia.',
        'O Glúteo Maxx combina recursos que estimulam a musculatura e o colágeno da região, promovendo glúteos mais firmes, empinados e com melhor contorno, sem procedimentos cirúrgicos.',
        ['Glúteos mais firmes e empinados', 'Melhora o contorno', 'Reduz a flacidez', 'Sem cirurgia'],
        'Em média 10 sessões, 1 a 2 vezes por semana', { badge: 'popular' }),
      S('svc-gordura', 'Gordura Localizada, Celulite e Estrias', 'corporal', 60, 180, '1596178060671-7a80dc8059ea',
        'Tratamentos combinados para reduzir medidas, suavizar a celulite e melhorar o aspecto das estrias.',
        'Protocolo personalizado que combina técnicas e tecnologias para cada necessidade: redução de gordura localizada, melhora da celulite e tratamento de estrias. Definido após avaliação corporal completa.',
        ['Reduz medidas', 'Suaviza a celulite', 'Melhora o aspecto das estrias', 'Protocolo personalizado'],
        'Número de sessões conforme avaliação')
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
      mkAppt({ clientName: 'Camila Rocha', phone: '11976543210', serviceId: 'svc-microagulhamento', date: nextOpen(1), time: '14:00', status: 'pendente', coupon: 'BEMVINDA10', discount: 28 }),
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
      { id: 'rv-1', name: 'Mariana S.', rating: 5, service: 'Limpeza de Pele', text: 'Atendimento impecável! Minha pele nunca ficou tão limpa e luminosa. Ambiente lindo e super acolhedor.', approved: true, date: d(-20) },
      { id: 'rv-2', name: 'Camila R.', rating: 5, service: 'Toxina Botulínica (Botox)', text: 'A Cristiana entendeu exatamente o que eu queria. Resultado natural, ninguém percebe que fiz, só que estou mais descansada!', approved: true, date: d(-15) },
      { id: 'rv-3', name: 'Fernanda L.', rating: 5, service: 'Drenagem Linfática', text: 'Saio de cada sessão me sentindo mais leve. Atendimento atencioso e muito cuidadoso.', approved: true, date: d(-12) },
      { id: 'rv-4', name: 'Juliana P.', rating: 5, service: 'Preenchimento Labial', text: 'Meus lábios ficaram lindos e harmoniosos, exatamente como eu queria. Super recomendo!', approved: true, date: d(-9) },
      { id: 'rv-5', name: 'Beatriz A.', rating: 5, service: 'Peelings Faciais', text: 'As manchinhas do meu rosto clarearam muito já na segunda sessão. Recomendo de olhos fechados!', approved: true, date: d(-6) },
      { id: 'rv-6', name: 'Larissa M.', rating: 5, service: 'Glúteo Maxx', text: 'Já vejo diferença no contorno e na firmeza. Profissional excelente e muito cuidadosa.', approved: true, date: d(-3) },
      { id: 'rv-7', name: 'Renata C.', rating: 5, service: 'Skinbooster', text: 'Pele hidratada e com brilho, amei o resultado!', approved: false, date: d(-1) }
    ];

    const gallery = [
      { id: 'gl-1', url: IMG('1552693673-1bf958298935'), category: 'ambiente', caption: 'Recepção acolhedora' },
      { id: 'gl-2', url: IMG('1560750588-73207b1ef5b8'), category: 'ambiente', caption: 'Sala de tratamentos' },
      { id: 'gl-3', url: IMG('1600334089648-b0d9d3028eb2'), category: 'ambiente', caption: 'Espaço de massagem' },
      { id: 'gl-4', url: IMG('1540555700478-4be289fbecef'), category: 'ambiente', caption: 'Ambiente relaxante' },
      { id: 'gl-5', url: IMG('1570172619644-dfd03ed5d881'), category: 'resultados', caption: 'Limpeza de pele: pele renovada' },
      { id: 'gl-6', url: IMG('1487412947147-5cebf100ffc2'), category: 'resultados', caption: 'Bioestimulador de colágeno' },
      { id: 'gl-7', url: IMG('1616394584738-fc6e612e71b9'), category: 'resultados', caption: 'Microagulhamento: textura uniforme' },
      { id: 'gl-8', url: IMG('1522337360788-8b13dee7a37e'), category: 'resultados', caption: 'Preenchimento labial' }
    ];

    const expenses = [];
    const clients = [];

    return { settings, services, coupons, appointments, blocks, reviews, gallery, expenses, clients };
  }

  /* ------------------------------------------------------------------ */
  /* Repositório genérico (troque por fetch() na integração com back-end) */
  /* ------------------------------------------------------------------ */
  /* Envio ao servidor (modo online): só o que mudou desde a última leitura */
  const snapshots = {};
  const pending = [];
  function remoteSave(col, rows) {
    if (!REMOTE || !isAdmin) return;
    const prev = snapshots[col] || new Map();
    const next = new Map(rows.map((r) => [r.id, JSON.stringify(r)]));
    const upserts = rows.filter((r) => prev.get(r.id) !== next.get(r.id)).map((r) => ({ id: r.id, data: r, updated_at: new Date().toISOString() }));
    const deletes = [...prev.keys()].filter((id) => !next.has(id));
    snapshots[col] = next;
    pending.push((async () => {
      for (let i = 0; i < upserts.length; i += 500) {
        const { error } = await sb.from(col).upsert(upserts.slice(i, i + 500));
        if (error) throw error;
      }
      if (deletes.length) {
        const { error } = await sb.from(col).delete().in('id', deletes);
        if (error) throw error;
      }
    })());
  }
  function remoteSaveSettings(s) {
    if (!REMOTE || !isAdmin) return;
    const data = clone(s); delete data.adminPassword;
    pending.push(sb.from('settings').upsert({ id: 'main', data, updated_at: new Date().toISOString() }).then(({ error }) => { if (error) throw error; }));
  }
  async function flush() {
    if (!pending.length) return;
    const list = pending.splice(0);
    try { await Promise.all(list); }
    catch (e) {
      console.warn(e);
      try { await pullCols(COLLECTIONS); } catch (e2) { /* ignora */ }
      throw new ApiError('Não foi possível salvar no servidor' + (e && e.message ? ` (${e.message})` : '') + '. Verifique a internet e tente de novo.');
    }
  }

  const repo = {
    all(col) { return storage.read(col) || []; },
    save(col, rows) { storage.write(col, rows); remoteSave(col, rows); },
    settings() { return storage.read('settings'); },
    saveSettings(s) { storage.write('settings', s); remoteSaveSettings(s); }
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

  const respond = (v) => flush().then(() => clone(v));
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
  /* Clientes                                                            */
  /* ------------------------------------------------------------------ */
  /** Normaliza telefone BR para DDD + número (10 ou 11 dígitos). '' se inválido. */
  function normalizePhone(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
    if ((d.length === 11 || d.length === 12) && d.startsWith('0')) d = d.slice(1);
    return d.length === 10 || d.length === 11 ? d : '';
  }
  /** Mesmo número com/sem o 9 extra conta como o mesmo cliente */
  const phoneKey = (p) => { const d = normalizePhone(p); return d.length === 11 ? d.slice(0, 2) + d.slice(3) : d; };

  function upsertClientRow(rows, data) {
    const phone = normalizePhone(data.phone);
    if (!phone) return { status: 'skipped' };
    const name = String(data.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const key = phoneKey(phone);
    const found = rows.find((c) => phoneKey(c.phone) === key);
    if (found) {
      let changed = false;
      if (name && (!found.name || found.name === 'Sem nome' || data.preferName) && found.name !== name) { found.name = name; changed = true; }
      if (phone.length === 11 && found.phone.length === 10) { found.phone = phone; changed = true; }
      if (data.lastBooking && (!found.lastBooking || data.lastBooking > found.lastBooking)) { found.lastBooking = data.lastBooking; changed = true; }
      if (data.birthDate && !found.birthDate) { found.birthDate = data.birthDate; changed = true; }
      return { status: changed ? 'updated' : 'same', client: found };
    }
    const client = {
      id: uid('cl-'), name: name || 'Sem nome', phone, email: String(data.email || '').trim(),
      notes: String(data.notes || '').trim(), source: data.source || 'manual',
      createdAt: new Date().toISOString(), lastBooking: data.lastBooking || '', birthDate: data.birthDate || '', log: []
    };
    rows.push(client);
    return { status: 'added', client };
  }

  /* ------------------------------------------------------------------ */
  /* API pública                                                         */
  /* ------------------------------------------------------------------ */
  const Api = {
    CATEGORIES, STATUSES, ApiError, schedule,
    utils: { normalizePhone, phoneKey, toISODate, parseISODate, addDays, todayISO, toMin, fromMin, isValidISODate, isValidTime, uid, round2 },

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

    /* ---------- Clientes ---------- */
    clients: {
      /** Cria ou atualiza pelo telefone (não duplica) */
      upsert(data) {
        try {
          const rows = repo.all('clients');
          const r = upsertClientRow(rows, data);
          if (r.status === 'skipped') return fail('Telefone inválido. Use DDD + número.', 'phone');
          repo.save('clients', rows);
          return respond(r.client);
        } catch (e) { return Promise.reject(e); }
      },
      /** Importa vários contatos de uma vez: { added, updated, same, skipped } */
      importMany(list, source = 'importado') {
        try {
          const rows = repo.all('clients');
          const out = { added: 0, updated: 0, skipped: 0, same: 0 };
          (list || []).forEach((c) => { out[upsertClientRow(rows, Object.assign({ source }, c)).status] += 1; });
          repo.save('clients', rows);
          return respond(out);
        } catch (e) { return Promise.reject(e); }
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
          /* Salva/atualiza a cliente automaticamente */
          const clients = repo.all('clients');
          upsertClientRow(clients, { name, phone, source: input.source || 'agendamento online', lastBooking: appt.date, preferName: true });
          repo.save('clients', clients);
          return respond(appt);
        } catch (e) { return Promise.reject(e); }
      },
      /** Remarca (dia/horário/serviço) validando que o novo horário está livre.
          O horário antigo fica livre automaticamente. */
      reschedule(id, { date, time, serviceId }) {
        try {
          const settings = repo.settings();
          const rows = repo.all('appointments');
          const appt = rows.find((a) => a.id === id);
          if (!appt) return fail('Agendamento não encontrado.');
          const service = repo.all('services').find((s) => s.id === (serviceId || appt.serviceId));
          if (!service) return fail('Selecione um serviço.', 'serviceId');
          if (!isValidISODate(date)) return fail('Escolha uma data válida.', 'date');
          const unchanged = appt.date === date && appt.time === time && appt.serviceId === service.id;
          if (!unchanged) {
            const slots = schedule.buildSlots({
              settings, iso: date, blocks: repo.all('blocks'), appointments: rows,
              duration: service.duration, ignoreId: id, now: new Date(2000, 0, 1)
            });
            const slot = slots.find((s) => s.time === time);
            if (!slot || !slot.available) return fail('Este horário já está ocupado ou bloqueado. Escolha outro.', 'time');
            if (appt.date !== date || appt.time !== time) {
              appt.history = (appt.history || []).concat({ from: `${appt.date} ${appt.time}`, to: `${date} ${time}`, at: new Date().toISOString() });
            }
            if (appt.serviceId !== service.id) Object.assign(appt, { serviceId: service.id, serviceName: service.name, price: service.price, discount: 0, coupon: '', finalPrice: service.price });
            Object.assign(appt, { date, time, duration: service.duration });
            repo.save('appointments', rows);
          }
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

  /* ==================================================================== */
  /* Modo online (Supabase)                                                */
  /* Ativado quando services/config.js tem supabaseUrl e supabaseAnonKey.  */
  /*  - Visitantes: leem só a vitrine + horários ocupados (sem dados        */
  /*    pessoais) e agendam pela função create_booking do servidor.          */
  /*  - Administradora (login por e-mail): lê e grava tudo; cada gravação    */
  /*    local é enviada ao servidor antes de a promessa resolver.             */
  /* ==================================================================== */
  const AUTH_FLAG = 'clinica_admin_auth';
  const PRIVATE_COLS = ['appointments', 'blocks', 'coupons', 'expenses', 'clients'];
  let busyFetchedAt = 0;

  function setSessionFlag() {
    try { if (isAdmin) global.sessionStorage.setItem(AUTH_FLAG, '1'); else global.sessionStorage.removeItem(AUTH_FLAG); } catch (e) { /* ignora */ }
  }
  const sbError = (error) => {
    const msg = (error && error.message) || 'Erro de comunicação com o servidor.';
    return new ApiError(/Failed to fetch|NetworkError/i.test(msg) ? 'Sem conexão com o servidor. Verifique a internet.' : msg, (error && error.details) || null);
  };
  async function fetchAll(table) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select('data').range(from, from + 999);
      if (error) throw sbError(error);
      data.forEach((r) => out.push(r.data));
      if (data.length < 1000) return out;
    }
  }
  async function getSettingsRow() {
    const { data, error } = await sb.from('settings').select('data').eq('id', 'main').maybeSingle();
    if (error) throw sbError(error);
    return data ? data.data : null;
  }
  async function refreshBusy(force) {
    if (isAdmin) return;
    if (!force && Date.now() - busyFetchedAt < 20000) return;
    const s = repo.settings() || {};
    const d1 = todayISO();
    const d2 = toISODate(addDays(new Date(), (Number(s.bookingWindowDays) || 60) + 1));
    const { data, error } = await sb.rpc('get_busy', { d1, d2 });
    if (error) throw sbError(error);
    storage.write('appointments', (data.appointments || []).map((a, i) => ({ id: 'busy-' + i, date: a.date, time: a.time, duration: a.duration, status: 'confirmado' })));
    storage.write('blocks', (data.blocks || []).map((b, i) => Object.assign({ id: 'blk-' + i }, b)));
    busyFetchedAt = Date.now();
  }
  async function pullPublic() {
    const [settings, services, gallery, reviews] = await Promise.all([getSettingsRow(), fetchAll('services'), fetchAll('gallery'), fetchAll('reviews')]);
    const seed = buildSeed();
    const s = settings || seed.settings;
    delete s.adminPassword;
    storage.write('settings', s);
    storage.write('services', settings ? services : seed.services);
    storage.write('gallery', settings ? gallery : seed.gallery);
    storage.write('reviews', reviews);
    ['coupons', 'expenses', 'clients'].forEach((c) => storage.write(c, []));
    await refreshBusy(true);
  }
  async function pullCols(cols) {
    const results = await Promise.all(cols.map(fetchAll));
    cols.forEach((c, i) => {
      storage.write(c, results[i]);
      snapshots[c] = new Map(results[i].map((r) => [r.id, JSON.stringify(r)]));
    });
  }
  async function pullAdmin() {
    let settings = await getSettingsRow();
    if (!settings) {
      /* Banco novo: envia os dados iniciais da clínica (sem agenda e avaliações de exemplo) */
      const seed = buildSeed();
      settings = seed.settings; delete settings.adminPassword;
      const { error } = await sb.from('settings').upsert({ id: 'main', data: settings });
      if (error) throw sbError(error);
      for (const c of ['services', 'gallery', 'coupons']) {
        const { error: e2 } = await sb.from(c).upsert(seed[c].map((r) => ({ id: r.id, data: r })));
        if (e2) throw sbError(e2);
      }
    }
    storage.write('settings', settings);
    await pullCols(COLLECTIONS);
  }
  async function checkAdmin() {
    const { data, error } = await sb.rpc('is_admin');
    return !error && data === true;
  }

  function installRemote(api) {
    const local = {
      getSlots: api.booking.getSlots, getMonthAvailability: api.booking.getMonthAvailability,
      reschedule: api.booking.reschedule, create: api.create, validate: api.coupons.validate, update: api.settings.update
    };
    api.auth = {
      remote: true,
      isAdmin: () => isAdmin,
      async logout() {
        await sb.auth.signOut().catch(() => {});
        isAdmin = false; setSessionFlag();
        PRIVATE_COLS.forEach((c) => { storage.write(c, []); delete snapshots[c]; });
        await pullPublic().catch(() => {});
        return true;
      },
      async changePassword(pwd) {
        const { error } = await sb.auth.updateUser({ password: pwd });
        if (error) throw sbError(error);
        return true;
      }
    };
    api.init = async () => {
      try {
        const { data } = await sb.auth.getSession();
        isAdmin = !!(data && data.session) && await checkAdmin();
        if (isAdmin) await pullAdmin(); else await pullPublic();
      } catch (e) {
        console.warn('Supabase indisponível, usando dados em cache.', e);
        if (!storage.read('settings')) { const seed = buildSeed(); delete seed.settings.adminPassword; storage.write('settings', seed.settings); storage.write('services', seed.services); storage.write('gallery', seed.gallery); }
        COLLECTIONS.forEach((c) => { if (!Array.isArray(storage.read(c))) storage.write(c, []); });
      }
      setSessionFlag();
      return true;
    };
    /** Login por e-mail + senha (conta criada no Supabase e listada em public.admins) */
    api.settings.checkPassword = async (pwd, email) => {
      if (!email) throw new ApiError('Informe o e-mail.', 'email');
      const { error } = await sb.auth.signInWithPassword({ email: String(email).trim(), password: String(pwd) });
      if (error) return false;
      if (!(await checkAdmin())) {
        await sb.auth.signOut();
        throw new ApiError('Este e-mail não tem acesso de administradora. Cadastre-o na tabela "admins" do Supabase.', 'email');
      }
      isAdmin = true;
      await pullAdmin();
      setSessionFlag();
      return true;
    };
    api.settings.update = (patch) => {
      const p = clone(patch) || {};
      delete p.adminPassword;
      return local.update(p);
    };
    api.create = (col, data) => {
      if (isAdmin) return local.create(col, data);
      if (col === 'reviews') {
        return sb.rpc('submit_review', { p: data }).then(({ data: row, error }) => { if (error) throw sbError(error); return row; });
      }
      return fail('Acesso restrito à administração.');
    };
    api.coupons.validate = async (code, price) => {
      if (isAdmin) return local.validate(code, price);
      const { data, error } = await sb.rpc('validate_coupon', { p_code: String(code || ''), p_price: Number(price) || 0 });
      if (error) throw sbError(error);
      return data;
    };
    api.booking.getSlots = async (iso, serviceId) => { await refreshBusy().catch(() => {}); return local.getSlots(iso, serviceId); };
    api.booking.getMonthAvailability = async (y, m, sid) => { await refreshBusy().catch(() => {}); return local.getMonthAvailability(y, m, sid); };
    api.booking.create = async (input) => {
      const { data, error } = await sb.rpc('create_booking', { p: input });
      if (error) { busyFetchedAt = 0; throw sbError(error); }
      if (isAdmin) await pullCols(['appointments', 'clients']); else await refreshBusy(true).catch(() => {});
      return data;
    };
    api.booking.reschedule = async (id, change) => {
      if (!isAdmin) return fail('Acesso restrito à administração.');
      await pullCols(['appointments', 'blocks']); /* valida contra a agenda mais recente */
      return local.reschedule(id, change);
    };
    /** Recarrega tudo do servidor (ex.: agenda aberta enquanto clientes agendam) */
    api.refresh = async () => { if (isAdmin) await pullCols(COLLECTIONS); else await refreshBusy(true); return true; };
    api.reset = () => fail('No modo online, os dados ficam no Supabase e não podem ser restaurados por aqui.');
  }

  if (REMOTE) installRemote(Api);
  else {
    Api.auth = {
      remote: false,
      isAdmin: () => { try { return global.sessionStorage.getItem(AUTH_FLAG) === '1'; } catch (e) { return false; } },
      logout: () => respond(true),
      changePassword: (pwd) => Api.settings.update({ adminPassword: pwd })
    };
    Api.refresh = () => respond(true);
  }

  Api.REMOTE = REMOTE;
  global.Api = Api;
})(window);
