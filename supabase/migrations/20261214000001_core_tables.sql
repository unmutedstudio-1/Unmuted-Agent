-- Spec section 5.1: core outreach tables.
-- Enum-like fields use text + CHECK so values are easy to extend later.
-- RLS is on for every table with no policies: only the service role
-- (server-side workers and the dashboard backend) can read or write.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- batches -----------------------------------------------------------------
create table public.batches (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,                 -- e.g. "Mon Dec 14"
  start_date  date not null unique,
  size        int  not null default 20,
  picked_at   timestamptz,
  held_count  int  not null default 0,
  created_at  timestamptz not null default now()
);

-- founders ----------------------------------------------------------------
create table public.founders (
  id                       uuid primary key default gen_random_uuid(),
  slug                     text not null unique,        -- unguessable, e.g. acme-x7k2
  first_name               text not null,
  last_name                text,
  role                     text,
  company                  text not null,
  company_one_liner        text,
  yc_batch                 text,                        -- e.g. W27, F26
  founder_group            text check (founder_group in ('w27','f26','raised','news')),  -- spec: "group"
  timezone                 text,                        -- IANA
  email                    text,
  email_status             text not null default 'none'
                             check (email_status in ('valid','risky','invalid','none')),
  email_source             text,
  linkedin_url             text,
  x_handle                 text,
  x_user_id                text,
  x_dms_open               boolean,
  x_last_post_url          text,
  x_last_post_date         date,
  linkedin_last_post_url   text,
  linkedin_last_post_date  date,
  photo_url                text,
  headline                 text,
  hook                     text,
  hook_source_url          text,
  facts                    jsonb not null default '[]'::jsonb,  -- [{id, text, source_url}]
  assets                   jsonb not null default '{}'::jsonb,  -- {topics, audience, video_ideas, posts}
  batch_id                 uuid references public.batches(id) on delete set null,
  sequence_day             int,
  status                   text not null default 'queued'
                             check (status in ('queued','held','active','replied','interested','call',
                                               'pilot_paid','client','not_now','lost','do_not_contact','finished')),
  status_reason            text,
  signal_score             numeric not null default 0,
  experiment_arm           text,
  recheck_date             date,
  page_views               int not null default 0,
  page_last_viewed         timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create index founders_batch_idx   on public.founders (batch_id);
create index founders_status_idx  on public.founders (status);
create index founders_company_idx on public.founders (lower(company));
create index founders_email_idx   on public.founders (lower(email));
create trigger founders_updated_at before update on public.founders
  for each row execute function public.set_updated_at();

-- touches -----------------------------------------------------------------
create table public.touches (
  id                uuid primary key default gen_random_uuid(),
  founder_id        uuid not null references public.founders(id) on delete cascade,
  day               int  not null check (day between 1 and 30),
  channel           text not null check (channel in ('email','linkedin','x')),
  kind              text not null check (kind in ('li_request','li_message','x_follow','x_dm',
                                                  'email_1','email_2','email_3')),
  due_date          date not null,
  window_start      timestamptz,
  window_end        timestamptz,
  text              text,
  target_url        text,
  status            text not null default 'scheduled'
                      check (status in ('scheduled','ready','sent','skipped','cancelled','failed')),
  sent_by           text check (sent_by in ('agent','abhinav')),
  sent_at           timestamptz,
  skip_reason       text,
  gmail_thread_id   text,
  gmail_message_id  text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (founder_id, kind, day)
);
create index touches_due_idx     on public.touches (due_date, status);
create index touches_founder_idx on public.touches (founder_id);
create trigger touches_updated_at before update on public.touches
  for each row execute function public.set_updated_at();

-- replies -----------------------------------------------------------------
create table public.replies (
  id                  uuid primary key default gen_random_uuid(),
  founder_id          uuid references public.founders(id) on delete cascade,
  channel             text not null check (channel in ('email','linkedin','x','plan_page')),
  received_at         timestamptz not null default now(),
  text                text,
  classification      text,
  suggested_answer    text,
  alerted_at          timestamptz,
  handled_by_abhinav  boolean not null default false,
  created_at          timestamptz not null default now()
);
create index replies_founder_idx on public.replies (founder_id);

-- signals -----------------------------------------------------------------
create table public.signals (
  id          uuid primary key default gen_random_uuid(),
  founder_id  uuid references public.founders(id) on delete cascade,
  raw_handle  text,                 -- when the person isn't a founder row yet
  kind        text not null,
  source      text,
  weight      text check (weight in ('high','medium','low')),
  seen_at     timestamptz not null default now(),
  check (founder_id is not null or raw_handle is not null)
);
create index signals_founder_idx on public.signals (founder_id);
create index signals_seen_idx    on public.signals (seen_at);

-- experiments -------------------------------------------------------------
create table public.experiments (
  id          uuid primary key default gen_random_uuid(),
  element     text not null check (element in ('email_1_opener','email_1_subject','email_1_cta',
                                                 'x_dm','li_message')),
  variant_a   text not null,
  variant_b   text not null,
  started_at  timestamptz,
  sends_a     int not null default 0,
  sends_b     int not null default 0,
  replies_a   int not null default 0,
  replies_b   int not null default 0,
  status      text not null default 'planned' check (status in ('planned','running','done')),
  winner      text check (winner in ('a','b')),
  created_at  timestamptz not null default now()
);

-- mailboxes ---------------------------------------------------------------
create table public.mailboxes (
  address        text primary key,
  domain         text not null,
  daily_cap      int  not null default 0,
  sent_today     int  not null default 0,
  warmup_stage   int  not null default 0,
  bounces_7d     int  not null default 0,
  paused         boolean not null default true,
  paused_reason  text,
  created_at     timestamptz not null default now(),
  check (domain <> 'influensal.com' and address not ilike '%@influensal.com')
);

-- do_not_contact ----------------------------------------------------------
-- Matching fields are stored normalised: lower-case email/domain/company,
-- LinkedIn as "linkedin.com/in/<handle>", X handle lower-case without "@".
create table public.do_not_contact (
  id            uuid primary key default gen_random_uuid(),
  email         text,
  domain        text,
  linkedin_url  text,
  x_handle      text,
  company       text,
  person_name   text,
  reason        text not null check (reason in ('old_agent','said_stop','bounced','client','manual')),
  note          text,
  created_at    timestamptz not null default now(),
  check (coalesce(email, domain, linkedin_url, x_handle, company) is not null)
);
create index dnc_email_idx    on public.do_not_contact (email);
create index dnc_linkedin_idx on public.do_not_contact (linkedin_url);
create index dnc_x_idx        on public.do_not_contact (x_handle);
create index dnc_company_idx  on public.do_not_contact (company);
create index dnc_domain_idx   on public.do_not_contact (domain);

-- pilots ------------------------------------------------------------------
create table public.pilots (
  id                   uuid primary key default gen_random_uuid(),
  founder_id           uuid not null references public.founders(id) on delete restrict,
  paid_at              timestamptz,
  stripe_payment_id    text unique,
  start_monday         date,
  recording_booked_at  timestamptz,
  refunded             boolean not null default false,  -- set by Abhinav only
  created_at           timestamptz not null default now()
);
create index pilots_start_idx on public.pilots (start_monday);

alter table public.batches        enable row level security;
alter table public.founders       enable row level security;
alter table public.touches        enable row level security;
alter table public.replies        enable row level security;
alter table public.signals        enable row level security;
alter table public.experiments    enable row level security;
alter table public.mailboxes      enable row level security;
alter table public.do_not_contact enable row level security;
alter table public.pilots         enable row level security;
