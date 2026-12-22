-- The Unmuted Loop, step 1: Friday writing and approval.
-- Its posts and scripts live in their own table, NOT in content_posts, so the old daily poster can't see
-- them. Every switch starts off.

create table if not exists public.loop_weeks (
  week        date primary key check (extract(isodow from week) = 1),   -- the Monday it goes live
  status      text not null default 'idle' check (status in ('idle', 'writing', 'failed')),
  message     text,                                    -- what the writer is doing, or what went wrong
  started_at  timestamptz,
  written_at  timestamptz,
  cost_usd    numeric(8,4) not null default 0,
  updated_at  timestamptz not null default now()
);

create table if not exists public.loop_items (
  id           uuid primary key default gen_random_uuid(),
  week         date not null references public.loop_weeks(week) on delete cascade,
  day          date not null,                          -- US Eastern day
  platform     text not null check (platform in ('instagram', 'x', 'linkedin')),
  format       text not null check (format in ('tutorial', 'advice', 'big', 'small', 'post', 'article')),
  slot         text not null,                          -- x1..x4, art, li, ig: one item per day and slot
  slot_at      timestamptz not null,
  topic        text,
  title        text,                                   -- Instagram: the words on screen
  body         text not null default '',               -- the post, or the spoken words
  caption      text,                                   -- Instagram only
  graphics     jsonb not null default '[]'::jsonb,     -- Instagram: the words for each graphic
  screens      jsonb not null default '[]'::jsonb,     -- Instagram: screens to record
  picture      text,                                   -- X and LinkedIn: the picture idea
  giveaway     text,                                   -- tutorials: the file the caption promises
  note         text,                                   -- what Abhinav should check before saying yes
  facts        jsonb not null default '[]'::jsonb,     -- ids from content/loop/facts.md
  origin       text not null default 'writer' check (origin in ('writer', 'finished')),
  edited       boolean not null default false,         -- changed by Abhinav: the writer never replaces it
  status       text not null default 'draft' check (status in ('draft', 'approved')),
  approved_at  timestamptz,
  approved_by  text,
  work         text check (work in ('rewriting')),     -- a note is being worked on
  work_error   text,
  image_url    text,                                   -- the picture that goes out with it
  post_state   text check (post_state in ('sending', 'posted', 'failed', 'skipped')),
  external_id  text,
  posted_at    timestamptz,
  post_error   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default date_trunc('milliseconds', now()),   -- the page hands this back with a yes
  unique (day, slot),
  check (day >= week and day < week + 7),
  check ((status = 'approved') = (approved_at is not null)),
  check ((status = 'approved') = (approved_by is not null))
);
create index if not exists loop_items_week_idx on public.loop_items (week, slot_at);

-- A yes covers exactly the words that were read. Any change to them, by anyone, takes the yes back.
create or replace function public.loop_items_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.title, new.body, new.caption, new.graphics, new.screens, new.picture, new.image_url, new.giveaway, new.day, new.slot, new.platform, new.format)
     is distinct from
     (old.title, old.body, old.caption, old.graphics, old.screens, old.picture, old.image_url, old.giveaway, old.day, old.slot, old.platform, old.format) then
    if old.post_state in ('sending', 'posted') then
      raise exception 'This one already went out, so it can''t be changed.';
    end if;
    new.status = 'draft';
    new.approved_at = null;
    new.approved_by = null;
    new.updated_at = greatest(date_trunc('milliseconds', clock_timestamp()), old.updated_at + interval '1 millisecond');
  end if;
  return new;
end $$;
drop trigger if exists loop_items_guard on public.loop_items;
create trigger loop_items_guard before update on public.loop_items
  for each row execute function public.loop_items_guard();

-- The file each tutorial promises. The page on the website shows it only once it's approved.
create table if not exists public.loop_giveaways (
  id           uuid primary key default gen_random_uuid(),
  week         date not null references public.loop_weeks(week) on delete cascade,
  item_id      uuid unique references public.loop_items(id) on delete set null,
  word         text not null,                          -- the word people comment
  slug         text not null unique check (slug ~ '^[a-z0-9-]{1,60}$'),
  promise      text not null,
  page         jsonb,                                  -- everything the website page shows
  tests        jsonb not null default '[]'::jsonb,     -- each round: what was tried, what came back, what was wrong
  status       text not null default 'making' check (status in ('making', 'held', 'ready', 'approved')),
  reason       text,                                   -- why it was held, or what's being done
  started_at   timestamptz,
  cost_usd     numeric(8,4) not null default 0,
  approved_at  timestamptz,
  approved_by  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default date_trunc('milliseconds', now()),
  check ((status = 'approved') = (approved_at is not null and approved_by is not null))
);
create or replace function public.loop_giveaways_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.page is distinct from old.page then
    new.updated_at = greatest(date_trunc('milliseconds', clock_timestamp()), old.updated_at + interval '1 millisecond');
    if old.status = 'approved' and new.status = 'approved' then new.status = 'ready'; end if;
  end if;
  if new.status <> 'approved' then new.approved_at = null; new.approved_by = null; end if;
  return new;
end $$;
drop trigger if exists loop_giveaways_guard on public.loop_giveaways;
create trigger loop_giveaways_guard before update on public.loop_giveaways
  for each row execute function public.loop_giveaways_guard();

-- People who asked for a file. Kept for later. Nothing emails them.
create table if not exists public.loop_contacts (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null,
  name        text not null,
  email       text not null,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  times       int not null default 1,
  unique (slug, email)
);

-- The opening screen of one page. Public. The file itself is not in here.
create or replace function public.loop_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('slug', g.slug, 'open', g.page -> 'open')
  from loop_giveaways g where g.slug = p_slug and g.status = 'approved'
$$;

-- Saves the name and email, then hands over the file. Only the website's server has the token.
create or replace function public.loop_open_file(p_token text, p_slug text, p_name text, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  f jsonb;
  mail text := lower(btrim(p_email));
  who text := btrim(regexp_replace(p_name, '\s+', ' ', 'g'));
begin
  if p_token is null or p_token is distinct from (select value from app_secrets where name = 'pilot_writer_token') then
    raise exception 'not allowed';
  end if;
  select g.page into f from loop_giveaways g where g.slug = p_slug and g.status = 'approved';
  if f is null then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if who is null or length(who) not between 1 and 80
     or mail is null or length(mail) > 200 or mail !~ '^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$' then
    return jsonb_build_object('ok', false, 'error', 'details');
  end if;
  insert into loop_contacts (slug, name, email) values (p_slug, who, mail)
  on conflict (slug, email) do update set name = excluded.name, last_at = now(), times = loop_contacts.times + 1;
  return jsonb_build_object('ok', true, 'file', f - 'open');
end $$;
revoke all on function public.loop_page(text) from public;
revoke all on function public.loop_open_file(text, text, text, text) from public;
grant execute on function public.loop_page(text) to anon, authenticated, service_role;
grant execute on function public.loop_open_file(text, text, text, text) to anon, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('loop-pictures', 'loop-pictures', true, 4194304, array['image/jpeg','image/png'])
on conflict (id) do nothing;

alter table public.loop_giveaways enable row level security;
alter table public.loop_contacts enable row level security;
grant select, insert, update, delete on public.loop_giveaways, public.loop_contacts to service_role;
revoke all on public.loop_giveaways, public.loop_contacts from anon, authenticated;
alter table public.loop_weeks enable row level security;
alter table public.loop_items enable row level security;
grant select, insert, update, delete on public.loop_weeks, public.loop_items to service_role;
revoke all on public.loop_weeks, public.loop_items from anon, authenticated;

insert into public.settings (key, value, description) values
  ('loop_friday_on', 'false', 'Unmuted Loop: write next week by itself on Friday mornings. While off, the button on This week still works.'),
  ('loop_posting_on', 'false', 'Unmuted Loop: send approved posts to X and LinkedIn at their times. While off, nothing goes out.'),
  ('loop_giveaway_cap_usd', '1', 'Hard cap on making and testing one giveaway.'),
  ('loop_week_cap_usd', '2', 'Hard cap on the writing cost of one week.')
on conflict (key) do nothing;
