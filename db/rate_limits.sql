-- per-caller daily caps for anything the public key can write

create schema if not exists private;
grant usage on schema private to anon, authenticated;

create table if not exists public.rate_hits (
  ip text not null,
  kind text not null,
  day date not null default current_date,
  n integer not null default 0,
  primary key (ip, kind, day)
);

alter table public.rate_hits enable row level security;
revoke all on public.rate_hits from anon, authenticated;
grant select, insert, update, delete on public.rate_hits to service_role;

-- cloudflare sets the ip, a client can't; private schema so the API can't call it
create or replace function private.rate_ok(what text, cap integer)
returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  who text := coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'cf-connecting-ip', 'unknown');
  hits integer;
begin
  insert into public.rate_hits as r (ip, kind, day, n) values (who, what, current_date, 1)
  on conflict (ip, kind, day) do update set n = r.n + 1
  returning n into hits;
  if random() < 0.01 then
    delete from public.rate_hits where day < current_date - 1;
  end if;
  return hits <= cap;
end
$$;

revoke all on function private.rate_ok(text, integer) from public;
grant execute on function private.rate_ok(text, integer) to anon, authenticated, service_role;

-- new objects get no API access until a migration grants it
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
