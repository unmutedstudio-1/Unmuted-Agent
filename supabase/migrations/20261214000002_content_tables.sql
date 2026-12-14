-- Spec section 13: content engine tables (used in build step 8).
-- The spec names these tables but not their columns; these are a minimal
-- starting shape and can be changed when step 8 is built.

create table public.content_posts (
  id                        uuid primary key default gen_random_uuid(),
  platform                  text not null check (platform in ('x','linkedin')),
  kind                      text check (kind in ('how_to','opinion','list','client_lesson','lead_magnet','other')),
  slot_at                   timestamptz,
  text                      text,
  image_url                 text,
  sources                   jsonb not null default '[]'::jsonb,  -- every number traces to a source
  status                    text not null default 'draft'
                              check (status in ('draft','scheduled','held','killed','posted','failed','skipped')),
  check_notes               text,
  idea_from_inbox           boolean not null default false,
  external_post_id          text,
  posted_at                 timestamptz,
  founder_profile_visits    int not null default 0,
  founder_follows           int not null default 0,
  founder_keyword_comments  int not null default 0,
  created_at                timestamptz not null default now()
);
create index content_posts_slot_idx on public.content_posts (slot_at, status);

create table public.lead_magnets (
  id               uuid primary key default gen_random_uuid(),
  content_post_id  uuid references public.content_posts(id) on delete set null,
  platform         text not null check (platform in ('x','linkedin')),
  keyword          text not null,      -- e.g. PLAN
  posted_at        timestamptz,
  created_at       timestamptz not null default now()
);

create table public.magnet_requests (
  id               uuid primary key default gen_random_uuid(),
  lead_magnet_id   uuid references public.lead_magnets(id) on delete set null,
  platform         text not null check (platform in ('x','linkedin')),
  handle           text,
  name             text,
  profile_url      text,
  comment_text     text,
  is_founder       boolean,
  founder_id       uuid references public.founders(id) on delete set null,
  status           text not null default 'new'
                     check (status in ('new','researching','ready','delivered','skipped')),
  created_at       timestamptz not null default now()
);

alter table public.content_posts   enable row level security;
alter table public.lead_magnets    enable row level security;
alter table public.magnet_requests enable row level security;
