-- Anamnesia — configuração do Supabase
-- Rodar uma vez no SQL Editor do projeto (Supabase → SQL Editor → New query → Run).
-- Pode ser rodado de novo sem perder dados.
--
-- O servidor só guarda dados cifrados (AES-GCM no aparelho); iv/data/salt/check_* são base64.

-- ---------- registros (um por paciente) ----------
create table if not exists public.records (
  user_id    uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  id         text   not null,
  iv         text,                         -- nulo quando deleted = true (tombstone)
  data       text,
  deleted    boolean not null default false,
  updated_at bigint not null,              -- carimbo do aparelho (ms desde 1970)
  server_ts  timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists records_user_server_ts on public.records (user_id, server_ts);

-- ---------- chave do usuário (sal + verificador; não são segredos) ----------
create table if not exists public.user_keys (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  salt       text    not null,
  iterations integer not null,
  check_iv   text    not null,
  check_data text    not null,
  created_at timestamptz not null default now()
);

-- ---------- Row Level Security: cada usuário só enxerga as próprias linhas ----------
alter table public.records   enable row level security;
alter table public.user_keys enable row level security;

drop policy if exists records_select on public.records;
drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
create policy records_select on public.records for select to authenticated
  using (user_id = (select auth.uid()));
create policy records_insert on public.records for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy records_update on public.records for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- user_keys: só leitura e criação; não há update/delete, para a chave não ser trocada por engano
drop policy if exists user_keys_select on public.user_keys;
drop policy if exists user_keys_insert on public.user_keys;
create policy user_keys_select on public.user_keys for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_keys_insert on public.user_keys for insert to authenticated
  with check (user_id = (select auth.uid()));

revoke all on public.records, public.user_keys from anon;
grant select, insert, update on public.records   to authenticated;
grant select, insert         on public.user_keys to authenticated;

-- ---------- gatilho: recusa gravação mais antiga e carimba server_ts ----------
-- Numa atualização com updated_at menor que o já salvo, a linha fica como está
-- (retornar null ignora a alteração sem gerar erro, para não derrubar o lote do upsert).
create or replace function public.records_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.updated_at < old.updated_at then
      return null;
    end if;
    new.user_id := old.user_id;
    new.id      := old.id;
  end if;
  new.server_ts := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists records_guard on public.records;
create trigger records_guard
  before insert or update on public.records
  for each row execute function public.records_guard();

-- ---------- textos compartilhados por código (abrir em outro computador) ----------
-- O app cifra o texto com uma chave derivada do código (que nunca é enviado);
-- o servidor guarda só o hash do código e o texto cifrado, e cada código expira em até 24 h.
create table if not exists public.shares (
  id         text primary key,                -- SHA-256 do código
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  iv         text not null,
  data       text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.shares enable row level security;

drop policy if exists shares_select on public.shares;
drop policy if exists shares_insert on public.shares;
drop policy if exists shares_delete on public.shares;
create policy shares_select on public.shares for select to authenticated
  using (user_id = (select auth.uid()));
create policy shares_insert on public.shares for insert to authenticated
  with check (user_id = (select auth.uid())
              and expires_at <= now() + interval '24 hours 5 minutes'
              and length(data) < 300000);
create policy shares_delete on public.shares for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.shares from anon;
grant select, insert, delete on public.shares to authenticated;

-- leitura sem login, só com o hash exato do código e só antes de expirar
create or replace function public.get_share(p_id text)
returns table (iv text, data text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.iv, s.data, s.expires_at from public.shares s
  where s.id = p_id and s.expires_at > now();
$$;
revoke all on function public.get_share(text) from public;
grant execute on function public.get_share(text) to anon, authenticated;

-- a cada novo código, apaga os vencidos
create or replace function public.shares_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shares where expires_at < now();
  return null;
end;
$$;
-- função de gatilho: não precisa (nem deve) ser chamada pela API
revoke all on function public.shares_cleanup() from public, anon, authenticated;
revoke all on function public.records_guard() from public, anon, authenticated;
drop trigger if exists shares_cleanup on public.shares;
create trigger shares_cleanup
  after insert on public.shares
  for each statement execute function public.shares_cleanup();

-- ---------- liberar um aparelho novo pelo QR code (sem digitar a senha de criptografia) ----------
-- O aparelho novo (já logado com e-mail e senha) cria um pedido com a sua chave pública ECDH
-- e mostra um QR code com o id do pedido e um segredo que nunca vai ao servidor. O aparelho já
-- desbloqueado lê o QR, cifra a chave dos dados para o aparelho novo (ECDH + HKDF com o segredo)
-- e grava a resposta aqui. O servidor só vê chaves públicas e texto cifrado. Pedidos valem 3 min
-- (5 min de folga aqui) e são apagados pelo aparelho novo ou na limpeza a cada pedido.
create table if not exists public.key_links (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  pc_pub      text not null check (length(pc_pub) < 200),     -- chave pública do aparelho novo
  device      text check (length(device) < 200),              -- descrição do aparelho novo
  created_at  timestamptz not null default now(),
  phone_pub   text check (length(phone_pub) < 200),           -- chave pública do aparelho que liberou
  iv          text check (length(iv) < 100),
  data        text check (length(data) < 300),                -- chave dos dados cifrada
  answered_at timestamptz
);
alter table public.key_links enable row level security;

drop policy if exists key_links_select on public.key_links;
drop policy if exists key_links_insert on public.key_links;
drop policy if exists key_links_update on public.key_links;
drop policy if exists key_links_delete on public.key_links;
create policy key_links_select on public.key_links for select to authenticated
  using (user_id = (select auth.uid()));
create policy key_links_insert on public.key_links for insert to authenticated
  with check (user_id = (select auth.uid()) and phone_pub is null and data is null);
-- só responde uma vez, e só a pedidos recentes
create policy key_links_update on public.key_links for update to authenticated
  using (user_id = (select auth.uid()) and phone_pub is null and created_at > now() - interval '5 minutes')
  with check (user_id = (select auth.uid()));
create policy key_links_delete on public.key_links for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.key_links from anon, authenticated;
grant select, insert, delete on public.key_links to authenticated;
grant update (phone_pub, iv, data) on public.key_links to authenticated;

-- a resposta não muda o pedido (chave pública, dono, data) e carimba a hora
create or replace function public.key_links_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.phone_pub is not null then
    raise exception 'pedido já respondido';
  end if;
  new.id := old.id; new.user_id := old.user_id; new.pc_pub := old.pc_pub;
  new.device := old.device; new.created_at := old.created_at;
  new.answered_at := now();
  return new;
end;
$$;
drop trigger if exists key_links_guard on public.key_links;
create trigger key_links_guard
  before update on public.key_links
  for each row execute function public.key_links_guard();

-- a cada novo pedido, apaga os antigos
create or replace function public.key_links_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.key_links where created_at < now() - interval '10 minutes';
  return null;
end;
$$;
revoke all on function public.key_links_cleanup() from public, anon, authenticated;
revoke all on function public.key_links_guard() from public, anon, authenticated;
drop trigger if exists key_links_cleanup on public.key_links;
create trigger key_links_cleanup
  after insert on public.key_links
  for each statement execute function public.key_links_cleanup();
