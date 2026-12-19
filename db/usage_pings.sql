create table if not exists public.usage_pings (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null,
  sent_at timestamptz not null default now(),
  app_version text,
  platform text,
  arch text,
  ocr_engine text,
  screen_res text,              -- primary display, WxH physical px
  game_res text,                -- last OCR capture frame size
  ships text[],                 -- ships with a finished contract
  ocr_fields_total integer,     -- lifetime, not per launch
  ocr_fields_edited integer,
  ocr_edits jsonb,              -- edit counts per field kind
  space_delivery_piles boolean,
  contribute_training boolean,
  auto_capture boolean
);

create index if not exists usage_pings_client_idx on public.usage_pings (client_id);
create index if not exists usage_pings_sent_idx on public.usage_pings (sent_at);

alter table public.usage_pings enable row level security;

drop policy if exists usage_pings_insert on public.usage_pings;
create policy usage_pings_insert on public.usage_pings
  for insert to anon, authenticated
  with check (true);

grant insert on public.usage_pings to anon, authenticated;

create or replace view public.usage_latest as
  select distinct on (client_id) *
  from public.usage_pings
  order by client_id, sent_at desc;

create or replace view public.usage_overview as
select
  count(*)                                                        as unique_users,
  count(*) filter (where sent_at > now() - interval '7 days')     as active_7d,
  count(*) filter (where sent_at > now() - interval '30 days')    as active_30d,
  sum(ocr_fields_total)                                           as ocr_fields_read,
  sum(ocr_fields_edited)                                          as ocr_fields_corrected,
  round(100.0 * (1 - nullif(sum(ocr_fields_edited), 0)::numeric
                     / nullif(sum(ocr_fields_total), 0)), 1)      as ocr_accuracy_pct
from public.usage_latest;

create or replace view public.usage_ships as
  select ship, count(*) as users
  from public.usage_latest, unnest(ships) as ship
  group by ship
  order by users desc;

create or replace view public.usage_engines as
  select ocr_engine, count(*) as users
  from public.usage_latest
  group by ocr_engine
  order by users desc;

create or replace view public.usage_resolutions as
select
  coalesce(game_res, screen_res)                                  as res,
  count(*)                                                        as users,
  sum(ocr_fields_total)                                           as ocr_fields_read,
  sum(ocr_fields_edited)                                          as ocr_fields_corrected,
  round(100.0 * (1 - nullif(sum(ocr_fields_edited), 0)::numeric
                     / nullif(sum(ocr_fields_total), 0)), 1)      as ocr_accuracy_pct
from public.usage_latest
group by 1
order by users desc;

-- owner-run views were open to public key
alter view public.usage_latest set (security_invoker = on);
alter view public.usage_overview set (security_invoker = on);
alter view public.usage_ships set (security_invoker = on);
alter view public.usage_engines set (security_invoker = on);
alter view public.usage_resolutions set (security_invoker = on);
revoke all on public.usage_latest, public.usage_overview, public.usage_ships, public.usage_engines, public.usage_resolutions
  from anon, authenticated;

revoke all on public.usage_pings from anon, authenticated;
grant insert on public.usage_pings to anon, authenticated;
grant select, insert, update, delete on public.usage_pings to service_role;

-- daily ping, cap only stops floods
drop policy if exists usage_pings_cap on public.usage_pings;
create policy usage_pings_cap on public.usage_pings as restrictive
  for insert to anon, authenticated
  with check (private.rate_ok('ping', 30));
