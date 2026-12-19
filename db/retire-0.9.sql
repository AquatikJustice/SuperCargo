-- 1.0 push only, breaks 0.9 clients
drop policy if exists crew_sessions_rw on public.crew_sessions;
revoke all on public.crew_sessions from anon, authenticated;
alter publication supabase_realtime drop table public.crew_sessions;

drop policy if exists "clients can insert box size reports" on public.box_size_reports;
revoke all on public.box_size_reports from anon, authenticated;
