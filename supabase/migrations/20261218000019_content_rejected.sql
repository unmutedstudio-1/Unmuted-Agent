-- Rejected drafts are kept so Abhinav can see what the writer threw out and why (Dec 15).
alter table public.content_posts drop constraint if exists content_posts_status_check;
alter table public.content_posts add constraint content_posts_status_check
  check (status in ('draft','scheduled','held','killed','posted','failed','skipped','rejected'));
