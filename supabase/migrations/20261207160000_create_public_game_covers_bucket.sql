insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'game-covers',
  'game-covers',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Users upload their own game covers"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'game-covers'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Users delete their own game covers"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'game-covers'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
