-- crowd box breakdowns, one row per hand-fixed line; matched on game, contract, commodity, scu only

create table if not exists public.box_votes (
  id bigint generated always as identity primary key,
  voted_at timestamptz not null default now(),
  client_id uuid not null,
  app_version text,
  game_version text not null,
  contract_name text not null,
  mission_id text not null,
  status text,
  commodity text not null,
  scu int not null,
  boxes text not null,
  pickup text not null default '',
  destination text not null default '',
  unique (client_id, mission_id, commodity, scu, destination)
);

create index if not exists box_votes_print_idx on public.box_votes (game_version, contract_name);

-- clients only go through the two functions below
alter table public.box_votes enable row level security;
revoke all on public.box_votes from anon, authenticated;
grant select, insert, update, delete on public.box_votes to service_role;

-- "32:5,16:1", biggest first; null unless every size is real and they add up
create or replace function public.box_canon(boxes text, scu int)
returns text
language sql immutable
set search_path = ''
as $$
  select string_agg(s || ':' || n, ',' order by s desc)
  from (
    select m[1]::int as s, sum(m[2]::int) as n
    from regexp_matches(boxes, '(\d+):(\d+)', 'g') as m
    where boxes ~ '^\d{1,2}:\d{1,4}(,\d{1,2}:\d{1,4}){0,6}$'
    group by 1
  ) p
  having bool_and(s in (1, 2, 4, 8, 16, 24, 32) and n > 0) and sum(s * n) = scu
$$;

create or replace function public.box_vote(
  client uuid, app text, game text, contract text, mission text, outcome text, votes jsonb
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v jsonb;
  n int;
  b text;
begin
  if game !~ '^\d{1,2}\.\d{1,3}$' or length(contract) not between 1 and 200
    or length(mission) not between 1 and 64
    or jsonb_typeof(votes) <> 'array' or jsonb_array_length(votes) > 30
    or not private.rate_ok('vote', 100) then
    return;
  end if;
  for v in select * from jsonb_array_elements(votes) loop
    if coalesce(v->>'scu', '') !~ '^\d{1,6}$' or length(trim(coalesce(v->>'commodity', ''))) not between 1 and 80 then
      continue;
    end if;
    n := (v->>'scu')::int;
    b := public.box_canon(v->>'boxes', n);
    if b is null then
      continue;
    end if;
    insert into public.box_votes
      (client_id, app_version, game_version, contract_name, mission_id, status, commodity, scu, boxes, pickup, destination)
    values (
      client, left(app, 20), game, contract, mission, left(outcome, 20), lower(trim(v->>'commodity')), n, b,
      left(coalesce(v->>'pickup', ''), 200), left(coalesce(v->>'destination', ''), 200)
    )
    on conflict (client_id, mission_id, commodity, scu, destination) do update
      set boxes = excluded.boxes, status = excluded.status, app_version = excluded.app_version, voted_at = now();
  end loop;
end
$$;

-- each device's latest per print; ties answer nothing; capped so junk can't bloat it
create or replace function public.box_lookup(game text, contract text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with latest as (
    select distinct on (client_id, commodity, scu) commodity, scu, boxes
    from public.box_votes
    where game_version = game and contract_name = contract
    order by client_id, commodity, scu, voted_at desc
  ), tally as (
    select commodity, scu, boxes, count(*) as n from latest group by 1, 2, 3
  ), ranked as (
    select commodity, scu, boxes, n, row_number() over w as rn, lead(n) over w as runner
    from tally
    window w as (partition by commodity, scu order by n desc)
  )
  select coalesce(jsonb_object_agg(commodity || '|' || scu, boxes), '{}'::jsonb)
  from (
    select commodity, scu, boxes
    from ranked
    where rn = 1 and (runner is null or n > runner)
    order by n desc
    limit 100
  ) top
$$;

revoke all on function public.box_canon(text, int) from public, anon, authenticated;
revoke all on function public.box_vote(uuid, text, text, text, text, text, jsonb) from public;
revoke all on function public.box_lookup(text, text) from public;
grant execute on function public.box_vote(uuid, text, text, text, text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.box_lookup(text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
