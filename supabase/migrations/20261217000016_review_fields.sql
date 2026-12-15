-- Review screen: who approved, edited or dropped a held founder, and when.
alter table public.founders add column if not exists reviewed_at timestamptz;
alter table public.founders add column if not exists reviewed_by text;
create index if not exists touches_founder_sent_idx on public.touches (founder_id, sent_at desc) where status = 'sent';
create index if not exists replies_received_idx on public.replies (received_at desc);
