-- crew mode from 1.0: the leader's sign-in writes, only sign-ins that joined by code read

create table if not exists public.crews (
  code text primary key,
  leader uuid not null default auth.uid(),
  rev integer not null default 0,
  payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists crews_updated_idx on public.crews (updated_at);

create table if not exists public.crew_members (
  code text not null references public.crews (code) on delete cascade,
  user_id uuid not null default auth.uid(),
  joined_at timestamptz not null default now(),
  primary key (code, user_id)
);

alter table public.crews enable row level security;
alter table public.crew_members enable row level security;

drop policy if exists crews_read on public.crews;
create policy crews_read on public.crews for select to authenticated
  using (
    leader = (select auth.uid())
    or exists (select 1 from public.crew_members m where m.code = crews.code and m.user_id = (select auth.uid()))
  );

drop policy if exists crews_start on public.crews;
create policy crews_start on public.crews for insert to authenticated
  with check (leader = (select auth.uid()));

drop policy if exists crews_cap on public.crews;
create policy crews_cap on public.crews as restrictive for insert to authenticated
  with check (private.rate_ok('crew', 30));

drop policy if exists crews_write on public.crews;
create policy crews_write on public.crews for update to authenticated
  using (leader = (select auth.uid()))
  with check (leader = (select auth.uid()));

drop policy if exists crews_end on public.crews;
create policy crews_end on public.crews for delete to authenticated
  using (leader = (select auth.uid()));

-- read policy above looks itself up here
drop policy if exists crew_members_own on public.crew_members;
create policy crew_members_own on public.crew_members for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.crews, public.crew_members from anon, authenticated;
grant select, insert, update, delete on public.crews to authenticated;
grant select on public.crew_members to authenticated;
grant select, insert, update, delete on public.crews, public.crew_members to service_role;

-- false = no such crew
create or replace function public.crew_join(crew text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.crews where code = crew) then
    return false;
  end if;
  insert into public.crew_members (code, user_id) values (crew, auth.uid()) on conflict do nothing;
  return true;
end
$$;

revoke all on function public.crew_join(text) from public, anon;
grant execute on function public.crew_join(text) to authenticated, service_role;

-- force-quit leaders leave rows behind; each new crew sweeps them
create or replace function public.crews_sweep()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.crews where updated_at < now() - interval '24 hours';
  return new;
end
$$;

revoke all on function public.crews_sweep() from public, anon, authenticated;
drop trigger if exists crews_sweep on public.crews;
create trigger crews_sweep before insert on public.crews for each statement execute function public.crews_sweep();

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'crews') then
    alter publication supabase_realtime add table public.crews;
  end if;
end
$$;

notify pgrst, 'reload schema';
