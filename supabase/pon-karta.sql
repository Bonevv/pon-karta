-- PON Карта — данни в Supabase (безплатен облак с база данни PostgreSQL)
-- PON Karta — storage in Supabase (free hosted PostgreSQL)
--
-- Как / How:
--   1. supabase.com → New project (регион Frankfurt е най-близо).
--   2. SQL Editor → New query → поставете целия този файл.
--   3. Сменете паролата на реда с 'СМЕНЕТЕ-МЕ' (долу) и натиснете Run.
--   4. Project Settings → API: копирайте Project URL и ключа anon (public).
--   5. В приложението: Настройки → Къде стоят данните → Supabase.
--
-- Таблиците са заключени (RLS без правила): през публичния ключ не се виждат.
-- Достъпът е само през функцията pk_api и само с паролата.
-- Tables are locked (RLS, no policies); access only through pk_api with the password.

create table if not exists pk_meta (k text primary key, v text not null);
create table if not exists pk_objects (
  id text primary key,
  rev bigint not null,
  updated_at bigint not null default 0,
  data jsonb not null
);
create index if not exists pk_objects_rev_idx on pk_objects (rev);
create table if not exists pk_photos (
  id text primary key,
  name text,
  data text not null,
  created_at timestamptz not null default now()
);
create sequence if not exists pk_rev_seq;

alter table pk_meta enable row level security;
alter table pk_objects enable row level security;
alter table pk_photos enable row level security;
revoke all on pk_meta, pk_objects, pk_photos from anon, authenticated;

insert into pk_meta (k, v) values ('sid', md5(random()::text || clock_timestamp()::text)) on conflict (k) do nothing;

-- ↓↓↓ ПАРОЛАТА / PASSWORD ↓↓↓
insert into pk_meta (k, v) values ('password', 'СМЕНЕТЕ-МЕ')
  on conflict (k) do update set v = excluded.v;

-- Изтритите обекти пазят пълните си данни 30 дни (за кошчето); после остава кратка бележка.
-- Чисти се само от време на време при синхронизация.
create or replace function pk_cleanup() returns int
language sql
security definer
set search_path = public
as $$
  with upd as (
    update pk_objects set data = data - 'trash'
    where (data->>'deleted')::boolean is true and data ? 'trash'
      and updated_at < (extract(epoch from now()) * 1000)::bigint - 30::bigint * 86400000
    returning 1
  )
  select count(*)::int from upd;
$$;
revoke all on function pk_cleanup() from public, anon, authenticated;

create or replace function pk_api(req jsonb) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  pass text;
  sid text;
  since bigint;
  maxrev bigint;
  c jsonb;
  cur_upd bigint;
  inc_upd bigint;
  accepted int := 0;
  objs jsonb;
  photo text;
begin
  select v into pass from pk_meta where k = 'password';
  if pass is null or pass = 'СМЕНЕТЕ-МЕ' then
    return jsonb_build_object('ok', false, 'api', 2, 'error', 'Сменете паролата в SQL файла и го пуснете отново');
  end if;
  if req->>'password' is distinct from pass then
    perform pg_sleep(0.5);
    return jsonb_build_object('ok', false, 'api', 2, 'error', 'Грешна парола');
  end if;
  select v into sid from pk_meta where k = 'sid';

  if req->>'action' = 'ping' then
    select coalesce(max(rev), 0) into maxrev from pk_objects;
    return jsonb_build_object('ok', true, 'api', 2, 'sid', sid, 'rev', maxrev, 'folder', '');

  elsif req->>'action' = 'sync' then
    -- една синхронизация в даден момент — така номерата на промените вървят по ред
    perform pg_advisory_xact_lock(470211);
    select coalesce(max(rev), 0) into maxrev from pk_objects;
    if coalesce(req->>'sid', '') <> sid then
      return jsonb_build_object('ok', true, 'api', 2, 'reset', true, 'sid', sid, 'rev', maxrev);
    end if;
    since := coalesce((req->>'since')::bigint, 0);
    if since > maxrev then since := 0; end if;
    for c in select value from jsonb_array_elements(coalesce(req->'changes', '[]'::jsonb)) loop
      if jsonb_typeof(c->'id') is distinct from 'string' or c->>'id' = '' then continue; end if;
      inc_upd := coalesce(floor((c->>'updatedAt')::numeric), 0)::bigint;
      select updated_at into cur_upd from pk_objects where id = c->>'id';
      if not found or inc_upd >= cur_upd then
        insert into pk_objects (id, rev, updated_at, data)
          values (c->>'id', nextval('pk_rev_seq'), inc_upd, c - 'rev')
          on conflict (id) do update set rev = excluded.rev, updated_at = excluded.updated_at, data = excluded.data;
        accepted := accepted + 1;
      end if;
    end loop;
    select coalesce(max(rev), 0) into maxrev from pk_objects;
    if random() < 0.02 then perform pk_cleanup(); end if;
    if coalesce((req->>'pushOnly')::boolean, false) then
      return jsonb_build_object('ok', true, 'api', 2, 'sid', sid, 'rev', maxrev, 'accepted', accepted, 'objects', '[]'::jsonb);
    end if;
    select coalesce(jsonb_agg(data || jsonb_build_object('rev', rev) order by rev), '[]'::jsonb)
      into objs from pk_objects where rev > since;
    return jsonb_build_object('ok', true, 'api', 2, 'sid', sid, 'rev', maxrev, 'accepted', accepted, 'objects', objs);

  elsif req->>'action' = 'putPhoto' then
    if coalesce(req->>'id', '') !~ '^[A-Za-z0-9_-]{4,64}$' then
      return jsonb_build_object('ok', false, 'api', 2, 'error', 'Невалидно име на снимка');
    end if;
    insert into pk_photos (id, name, data) values (req->>'id', left(coalesce(req->>'name', ''), 60), req->>'data')
      on conflict (id) do nothing;
    return jsonb_build_object('ok', true, 'api', 2);

  elsif req->>'action' = 'getPhoto' then
    select data into photo from pk_photos where id = req->>'id';
    if photo is null then
      return jsonb_build_object('ok', false, 'api', 2, 'error', 'Снимката я няма');
    end if;
    return jsonb_build_object('ok', true, 'api', 2, 'data', photo);
  end if;

  return jsonb_build_object('ok', false, 'api', 2, 'error', 'Непознато действие');
end;
$$;

revoke all on function pk_api(jsonb) from public;
grant execute on function pk_api(jsonb) to anon, authenticated;
