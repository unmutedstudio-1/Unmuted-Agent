-- Step 7: signal targeting (10.1, 10.2), the learning loop (10.4), the Friday numbers (12)
-- and the Today page (7.8). Tables are reached with the server key only (default privileges).

-- Signals: what happened, where, and when the agent acted on it.
alter table public.signals add column if not exists detail text;
alter table public.signals add column if not exists url text;
alter table public.signals add column if not exists applied_at timestamptz;
alter table public.signals add column if not exists is_test boolean not null default false;
create index if not exists signals_seen_idx on public.signals (seen_at);
create index if not exists signals_founder_idx on public.signals (founder_id);

-- Warm inbound (10.1): someone engaged who isn't a founder we track yet.
-- The nightly picker moves YC founders from here to the front of the next batch;
-- everyone else stays here with a drafted DM for the Send Desk warm block.
create table if not exists public.warm_inbound (
  id              uuid primary key default gen_random_uuid(),
  platform        text not null check (platform in ('linkedin', 'x')),
  handle          text not null,              -- linkedin.com/in/slug or the X handle, normalised
  name            text,
  url             text,
  signal_kind     text not null,
  weight          text check (weight in ('high', 'medium', 'low')),
  source          text,
  draft_dm        text,
  status          text not null default 'open' check (status in ('open', 'done', 'dismissed', 'moved_to_batch')),
  yc_company_slug text,
  founder_id      uuid references public.founders(id) on delete set null,
  is_test         boolean not null default false,
  seen_at         timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  unique (platform, handle)
);
alter table public.warm_inbound enable row level security;

-- Founders: when a signal arrived before they were contacted (the picker takes them first).
alter table public.founders add column if not exists priority_at timestamptz;

-- Touches: which experiment and version the text came from (10.4).
alter table public.touches add column if not exists experiment_id uuid references public.experiments(id) on delete set null;
alter table public.touches add column if not exists arm text check (arm in ('a', 'b'));

-- Experiments: approval and the final result.
alter table public.experiments add column if not exists approved_at timestamptz;
alter table public.experiments add column if not exists ended_at timestamptz;
alter table public.experiments add column if not exists result jsonb;
alter table public.experiments add column if not exists note text;

-- The first test (10.4, Abhinav Dec 12): the email 1 subject line. Starts with the first real email 1.
insert into public.experiments (element, variant_a, variant_b, status, approved_at, note)
select 'email_1_subject', '{company} by Demo Day (W27) / {company} after YC (after Demo Day)', '{company} videos',
       'running', now(), 'First test, set in spec 10.4.'
where not exists (select 1 from public.experiments);

-- Friday reports, kept so the dashboard can show the latest one.
create table if not exists public.weekly_reports (
  id         bigserial primary key,
  week_end   date not null unique,
  text       text not null,
  numbers    jsonb,
  created_at timestamptz not null default now()
);
alter table public.weekly_reports enable row level security;

insert into public.settings (key, value, description) values
  ('money_goal_usd',          '10000', 'Today page: the monthly revenue goal (spec 7.8).'),
  ('client_monthly_usd',      '4000',  'Today page: what one Unmuted 90 client pays a month.'),
  ('signal_days',             '14',    'Signals older than this many days stop counting (10.1).'),
  ('batch_picker_enabled',    'false', 'Nightly batch picker (4.3, 4.4). Off until Abhinav turns it on.'),
  ('batch_research_enabled',  'false', 'Research picked founders automatically. Off until early January, so December costs nothing.'),
  ('weekly_targets',
   '{"founders_started":80,"held_share":0.25,"li_acceptance":0.30,"reply_rate":0.05,"interested":2,"pilots_month_one":2,"bounce_rate":0.02,"desk_minutes":15}',
   'Friday report targets (section 12). Starting guesses; the agent proposes new ones after four weeks.')
on conflict (key) do nothing;

-- 10.1: a founder already in a sequence who shows interest gets their next manual touch today.
-- A follow-back or an answered reply also makes the X DM available now. Founders not yet
-- contacted are left alone here: they go to the front of the next batch instead.
create or replace function public.signal_pull_forward(p_founder uuid, p_today date, p_dm boolean)
returns int language plpgsql security definer set search_path = public as $$
declare
  n int := 0;
  k int;
  t uuid;
begin
  if not exists (select 1 from touches where founder_id = p_founder and status = 'sent' and not is_test) then
    return 0;
  end if;
  if exists (select 1 from founders where id = p_founder and status in
      ('held','replied','interested','call','pilot_paid','client','not_now','lost','do_not_contact','finished')) then
    return 0;
  end if;
  select id into t from touches
   where founder_id = p_founder and channel in ('linkedin','x') and status in ('scheduled','ready')
     and due_date > p_today and not is_test
   order by due_date, day, id limit 1;
  if t is not null then
    update touches set due_date = p_today where id = t;
    n := n + 1;
  end if;
  if p_dm then
    update touches set due_date = p_today
     where founder_id = p_founder and kind = 'x_dm' and status in ('scheduled','ready')
       and due_date > p_today and not is_test;
    get diagnostics k = row_count;
    n := n + k;
  end if;
  return n;
end $$;
revoke execute on function public.signal_pull_forward(uuid, date, boolean) from public, anon, authenticated;
grant execute on function public.signal_pull_forward(uuid, date, boolean) to service_role;
