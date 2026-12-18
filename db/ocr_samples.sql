-- opt-in training uploads: private, insert-only, and a hard ceiling on what junk can fill

update storage.buckets
  set public = false, file_size_limit = 4194304, allowed_mime_types = array['image/png', 'application/json']
  where id = 'ocr-samples';

-- role-agnostic: the sb_publishable key does not authenticate as anon here
drop policy if exists ocr_insert_only on storage.objects;
create policy ocr_insert_only on storage.objects for insert
  with check (bucket_id = 'ocr-samples');

-- storage checks permission in a rolled-back step, so a per-ip counter never sticks; cap the bucket instead
create or replace function private.ocr_room()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(sum((metadata->>'size')::bigint), 0) < 600 * 1024 * 1024
  from storage.objects
  where bucket_id = 'ocr-samples'
$$;

revoke all on function private.ocr_room() from public;
grant execute on function private.ocr_room() to anon, authenticated, service_role;

drop policy if exists ocr_room on storage.objects;
create policy ocr_room on storage.objects as restrictive for insert
  with check (bucket_id <> 'ocr-samples' or private.ocr_room());
