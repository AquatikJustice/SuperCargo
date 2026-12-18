-- run with the 1.0 push: 0.9 Crew Mode and 0.9 box reports stop, forks on 0.9 code included
drop policy if exists crew_sessions_rw on public.crew_sessions;
revoke all on public.crew_sessions from anon, authenticated;
alter publication supabase_realtime drop table public.crew_sessions;

drop policy if exists "clients can insert box size reports" on public.box_size_reports;
revoke all on public.box_size_reports from anon, authenticated;
