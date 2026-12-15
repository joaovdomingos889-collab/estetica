-- =============================================================================
-- Estética Meu Realce: banco de dados no Supabase
-- Como usar: Supabase > SQL Editor > New query > cole TODO este arquivo > Run.
-- Pode rodar de novo sem perder dados (é idempotente).
-- =============================================================================

-- 1) Tabelas ------------------------------------------------------------------
-- Cada registro guarda o objeto completo em "data" (jsonb), igual ao site.
do $$
declare t text;
begin
  foreach t in array array['settings','services','coupons','appointments','blocks','reviews','gallery','expenses','clients'] loop
    execute format('create table if not exists public.%I (
      id text primary key,
      data jsonb not null,
      updated_at timestamptz not null default now()
    )', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create index if not exists appointments_date_idx on public.appointments ((data->>'date'));
create index if not exists blocks_date_idx on public.blocks ((data->>'date'));

-- Quem é administradora (e-mails com acesso total ao painel)
create table if not exists public.admins (email text primary key);
alter table public.admins enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- 2) Regras de acesso (RLS) ------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['settings','services','coupons','appointments','blocks','reviews','gallery','expenses','clients'] loop
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Público (site): só o que é vitrine. Nada de clientes, telefones, agenda, despesas ou cupons.
drop policy if exists public_read on public.settings;
create policy public_read on public.settings for select to anon, authenticated using (true);
drop policy if exists public_read on public.services;
create policy public_read on public.services for select to anon, authenticated using (true);
drop policy if exists public_read on public.gallery;
create policy public_read on public.gallery for select to anon, authenticated using (true);
drop policy if exists public_read on public.reviews;
create policy public_read on public.reviews for select to anon, authenticated using (coalesce((data->>'approved')::boolean, false));
drop policy if exists admin_self on public.admins;
create policy admin_self on public.admins for select to authenticated using (public.is_admin());

-- 3) Funções auxiliares ------------------------------------------------------------
create or replace function public._min(t text) returns int language sql immutable as $$
  select split_part(t, ':', 1)::int * 60 + split_part(t, ':', 2)::int;
$$;

create or replace function public._norm_phone(raw text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(raw, ''), '\D', '', 'g');
begin
  if length(d) in (12, 13) and left(d, 2) = '55' then d := substr(d, 3); end if;
  if length(d) in (11, 12) and left(d, 1) = '0' then d := substr(d, 2); end if;
  if length(d) in (10, 11) then return d; end if;
  return '';
end $$;

create or replace function public._phone_key(p text) returns text language sql immutable as $$
  select case when length(public._norm_phone(p)) = 11
              then left(public._norm_phone(p), 2) || substr(public._norm_phone(p), 4)
              else public._norm_phone(p) end;
$$;

create or replace function public._uid(prefix text) returns text language sql volatile as $$
  select prefix || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
$$;

-- 4) Horários ocupados (sem dados pessoais) ------------------------------------------
create or replace function public.get_busy(d1 text, d2 text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'appointments', coalesce((
      select jsonb_agg(jsonb_build_object('date', data->>'date', 'time', data->>'time', 'duration', (data->>'duration')::int))
      from public.appointments
      where data->>'date' between d1 and d2 and coalesce(data->>'status', '') <> 'cancelado'), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('date', data->>'date', 'allDay', coalesce((data->>'allDay')::boolean, false), 'start', data->>'start', 'end', data->>'end'))
      from public.blocks
      where data->>'date' between d1 and d2), '[]'::jsonb)
  );
$$;

-- 5) Cupom ---------------------------------------------------------------------------
create or replace function public.validate_coupon(p_code text, p_price numeric) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c jsonb; v_disc numeric; v_today text := to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD');
begin
  select data into c from public.coupons where upper(data->>'code') = upper(trim(coalesce(p_code, ''))) limit 1;
  if c is null then raise exception 'Cupom não encontrado.' using detail = 'coupon'; end if;
  if not coalesce((c->>'active')::boolean, false) then raise exception 'Este cupom não está ativo.' using detail = 'coupon'; end if;
  if coalesce(c->>'validUntil', '') <> '' and c->>'validUntil' < v_today then raise exception 'Este cupom expirou.' using detail = 'coupon'; end if;
  if c->>'type' = 'percent' then v_disc := round(p_price * (c->>'value')::numeric / 100, 2);
  else v_disc := least((c->>'value')::numeric, p_price); end if;
  return jsonb_build_object('code', c->>'code', 'type', c->>'type', 'value', (c->>'value')::numeric,
                            'discount', v_disc, 'finalPrice', round(p_price - v_disc, 2));
end $$;

-- 6) Agendamento pelo site (valida tudo no servidor e impede horário duplicado) ------------
create or replace function public.create_booking(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_settings jsonb; v_service jsonb; v_hours jsonb;
  v_name text := left(trim(regexp_replace(coalesce(p->>'clientName', ''), '\s+', ' ', 'g')), 80);
  v_phone text := public._norm_phone(p->>'phone');
  v_date text := p->>'date'; v_time text := p->>'time';
  v_d date; v_start int; v_end int; v_open int; v_close int;
  v_now timestamp := now() at time zone 'America/Sao_Paulo';
  v_coupon text := ''; v_disc numeric := 0; v_cp jsonb;
  v_appt jsonb; v_id text; v_cid text; v_client record;
begin
  if length(v_name) < 3 then raise exception 'Informe seu nome completo.' using detail = 'clientName'; end if;
  if v_phone = '' then raise exception 'Telefone inválido. Use DDD + número.' using detail = 'phone'; end if;
  if v_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Escolha uma data válida.' using detail = 'date'; end if;
  if coalesce(v_time, '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'Escolha um horário.' using detail = 'time'; end if;
  v_d := v_date::date;

  select data into v_settings from public.settings where id = 'main';
  select data into v_service from public.services where id = p->>'serviceId';
  if v_service is null or not coalesce((v_service->>'active')::boolean, false) then
    raise exception 'Selecione um serviço disponível.' using detail = 'serviceId';
  end if;

  -- Uma reserva por vez para o mesmo dia (evita duas pessoas no mesmo horário)
  perform pg_advisory_xact_lock(hashtext('booking:' || v_date));

  if v_d < v_now::date or v_d > v_now::date + coalesce((v_settings->>'bookingWindowDays')::int, 60) then
    raise exception 'Escolha uma data válida.' using detail = 'date';
  end if;
  v_hours := v_settings->'hours'->(extract(dow from v_d)::int);
  if v_hours is null or jsonb_typeof(v_hours) = 'null' then raise exception 'A clínica não abre neste dia.' using detail = 'date'; end if;
  if exists (select 1 from public.blocks b where b.data->>'date' = v_date and coalesce((b.data->>'allDay')::boolean, false)) then
    raise exception 'Este dia não está disponível.' using detail = 'date';
  end if;

  v_start := public._min(v_time);
  v_end := v_start + coalesce((v_service->>'duration')::int, 30);
  v_open := public._min(v_hours->>'open'); v_close := public._min(v_hours->>'close');
  if v_start < v_open or v_end > v_close then raise exception 'Horário fora do expediente.' using detail = 'time'; end if;
  if v_d = v_now::date and v_start < extract(hour from v_now)::int * 60 + extract(minute from v_now)::int + coalesce((v_settings->>'minAdvanceMinutes')::int, 60) then
    raise exception 'Este horário já passou ou está muito próximo. Escolha outro.' using detail = 'time';
  end if;
  if exists (
    select 1 from public.appointments a
    where a.data->>'date' = v_date and coalesce(a.data->>'status', '') <> 'cancelado'
      and v_start < public._min(a.data->>'time') + coalesce((a.data->>'duration')::int, 0)
      and v_end > public._min(a.data->>'time')
  ) or exists (
    select 1 from public.blocks b
    where b.data->>'date' = v_date and not coalesce((b.data->>'allDay')::boolean, false)
      and v_start < public._min(b.data->>'end') and v_end > public._min(b.data->>'start')
  ) then
    raise exception 'Este horário acabou de ficar indisponível. Escolha outro.' using detail = 'time';
  end if;

  if coalesce(trim(p->>'coupon'), '') <> '' then
    v_cp := public.validate_coupon(p->>'coupon', (v_service->>'price')::numeric);
    v_coupon := v_cp->>'code'; v_disc := (v_cp->>'discount')::numeric;
  end if;

  v_id := public._uid('ag-');
  v_appt := jsonb_build_object(
    'id', v_id, 'clientName', v_name, 'phone', v_phone,
    'serviceId', v_service->>'id', 'serviceName', v_service->>'name',
    'date', v_date, 'time', v_time, 'duration', (v_service->>'duration')::int,
    'price', (v_service->>'price')::numeric, 'coupon', v_coupon, 'discount', v_disc,
    'finalPrice', round((v_service->>'price')::numeric - v_disc, 2),
    'status', 'pendente', 'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'notes', '', 'origin', 'site');
  insert into public.appointments (id, data) values (v_id, v_appt);

  -- Salva/atualiza a cliente (sem duplicar o telefone)
  select id, data into v_client from public.clients c where public._phone_key(c.data->>'phone') = public._phone_key(v_phone) limit 1;
  if v_client.id is null then
    v_cid := public._uid('cl-');
    insert into public.clients (id, data) values (v_cid, jsonb_build_object(
      'id', v_cid, 'name', v_name, 'phone', v_phone, 'email', '', 'notes', '', 'source', 'agendamento online',
      'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'lastBooking', v_date));
  else
    update public.clients set data = data || jsonb_build_object('name', v_name, 'lastBooking', greatest(coalesce(data->>'lastBooking', ''), v_date)), updated_at = now()
    where id = v_client.id;
  end if;

  return v_appt;
end $$;

-- 7) Avaliação enviada pelo site (entra como "aguardando aprovação") --------------------
create or replace function public.submit_review(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_id text := public._uid('rv-'); v jsonb;
begin
  if length(trim(coalesce(p->>'name', ''))) < 2 or length(trim(coalesce(p->>'text', ''))) < 5 then
    raise exception 'Preencha nome e comentário.';
  end if;
  v := jsonb_build_object(
    'id', v_id, 'name', left(trim(p->>'name'), 60),
    'rating', greatest(1, least(5, coalesce((p->>'rating')::int, 5))),
    'service', left(coalesce(p->>'service', ''), 80), 'text', left(trim(p->>'text'), 600),
    'approved', false, 'date', to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD'));
  insert into public.reviews (id, data) values (v_id, v);
  return v;
end $$;

-- 8) Permissões das funções ------------------------------------------------------------
revoke all on function public.get_busy(text, text) from public;
revoke all on function public.validate_coupon(text, numeric) from public;
revoke all on function public.create_booking(jsonb) from public;
revoke all on function public.submit_review(jsonb) from public;
grant execute on function public.get_busy(text, text) to anon, authenticated;
grant execute on function public.validate_coupon(text, numeric) to anon, authenticated;
grant execute on function public.create_booking(jsonb) to anon, authenticated;
grant execute on function public.submit_review(jsonb) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- 8b) Permissões das tabelas (projetos novos do Supabase não liberam automaticamente).
-- As regras de RLS acima continuam valendo: visitante só lê a vitrine; o resto exige ser admin.
grant usage on schema public to anon, authenticated;
grant select on public.settings, public.services, public.gallery, public.reviews to anon;
grant select, insert, update, delete on
  public.settings, public.services, public.coupons, public.appointments, public.blocks,
  public.reviews, public.gallery, public.expenses, public.clients to authenticated;
grant select on public.admins to authenticated;

-- 9) SUA CONTA DE ADMINISTRADORA -------------------------------------------------------
-- Troque pelo e-mail que você cadastrar em Authentication > Users e rode esta linha:
-- insert into public.admins (email) values ('seu-email@exemplo.com') on conflict do nothing;
