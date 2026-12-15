-- Step 8, the content engine (section 13). Writes tomorrow's X and LinkedIn posts at 21:00 IST,
-- shows them on Today for the veto window, and posts them on schedule only once posting is on.

-- Posts: one row per slot. post_day is the US day the posts belong to (13.1).
alter table public.content_posts
  add column if not exists post_day date,
  add column if not exists slot text,                         -- x1..x5 or li
  add column if not exists topic text,                        -- what it's about, for the founder tally (13.2a)
  add column if not exists hook_type text,
  add column if not exists idea_id bigint,
  add column if not exists origin text not null default 'agent' check (origin in ('agent', 'old_app')),
  add column if not exists killed_at timestamptz,
  add column if not exists killed_by text,
  add column if not exists post_error text,
  add column if not exists attempts int not null default 0,
  add column if not exists cost_usd numeric(8,4) not null default 0,
  add column if not exists is_test boolean not null default false;
alter table public.content_posts drop constraint if exists content_posts_kind_check;
alter table public.content_posts add constraint content_posts_kind_check
  check (kind in ('how_to','opinion','list','client_lesson','lead_magnet','other'));
create index if not exists content_posts_day_idx on public.content_posts (post_day, platform);
grant select, insert, update, delete on public.content_posts to service_role;

-- The know-how bank: non-obvious, sourced tactics the posts are built on (copied from the old app).
create table if not exists public.knowhow (
  id           bigserial primary key,
  text         text not null,
  why          text,
  quote        text,              -- the sentence on the page that proves it
  source_url   text,
  source_title text,
  origin       text not null default 'research' check (origin in ('research', 'mine', 'memo')),
  used         int not null default 0,
  old_id       int unique,        -- its id in the old app, for the copy
  created_at   timestamptz not null default now()
);
alter table public.knowhow enable row level security;
grant select, insert, update, delete on public.knowhow to service_role;
grant usage, select on sequence public.knowhow_id_seq to service_role;

-- The idea inbox (13.2a): "idea: ..." texted to the Telegram bot goes to the top of the topic list.
create table if not exists public.content_ideas (
  id          bigserial primary key,
  text        text not null,
  source      text not null default 'telegram',
  used_at     timestamptz,
  post_id     uuid references public.content_posts(id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.content_ideas enable row level security;
grant select, insert, update, delete on public.content_ideas to service_role;
grant usage, select on sequence public.content_ideas_id_seq to service_role;

-- X and LinkedIn sign-ins for posting. X refresh tokens rotate on every use, so the newest one lives here.
create table if not exists public.oauth_tokens (
  provider       text primary key check (provider in ('x', 'linkedin')),
  access_token   text,
  refresh_token  text,
  expires_at     timestamptz,
  scope          text,
  account_id     text,             -- X user id, or the LinkedIn person URN
  account_name   text,
  updated_at     timestamptz not null default now()
);
alter table public.oauth_tokens enable row level security;
grant select, insert, update, delete on public.oauth_tokens to service_role;

insert into public.settings (key, value, description) values
  ('content_posting', 'false', 'Posting switch. Posts are written and shown for veto while this is off; nothing goes out until Abhinav turns it on.'),
  ('plan_pages_live', 'false', 'Plan pages are live on unmutedstudio.com. Until then LinkedIn posts leave out the "comment PLAN" offer (Abhinav, Dec 16).'),
  ('content_x_slots', '["18:45","21:45","00:15","02:45","05:30"]', 'X slots in IST through the US day; the 5th is used only when there is a 5th strong post.'),
  ('content_li_slot_magnet', '"12:30"', 'LinkedIn slot on lead magnet days (Mon, Wed, Fri).'),
  ('content_li_slot', '"19:30"', 'LinkedIn slot on other days.'),
  ('content_write_time', '"21:00"', 'When tomorrow''s posts are written and shown for veto (IST).'),
  ('content_daily_cap_usd', '0.6', 'Hard cap on writing cost per day.')
on conflict (key) do nothing;
