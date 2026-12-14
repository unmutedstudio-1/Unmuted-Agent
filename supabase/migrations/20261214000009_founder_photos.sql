-- Founder photos are copied into our own storage: YC's avatar links expire after an hour.
-- Public read so the Send Desk and plan pages can show them; only the server key can write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('founder-photos', 'founder-photos', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
