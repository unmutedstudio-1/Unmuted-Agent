-- Step 6: plan pages and the self-serve pilot (spec 6.2 and 10.3).
-- The website (unmutedstudio.com) talks to this database only through the functions below,
-- with the public key. It never holds the service-role key.

-- Pilots: a payment from an old /for page has no founder row here, so founder_id may be empty.
alter table public.pilots alter column founder_id drop not null;
alter table public.pilots add column if not exists slug text;
alter table public.pilots add column if not exists customer_email text;
alter table public.pilots add column if not exists is_test boolean not null default false;

-- Secrets the database checks itself (the webhook's writer token). No grants: only functions read it.
create table if not exists public.app_secrets (
  name  text primary key,
  value text not null
);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;
insert into public.app_secrets (name, value)
values ('pilot_writer_token', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (name) do nothing;

-- Mondays no pilot may start on (the holiday pause, Dec 21 to Jan 1), and the lead time.
insert into public.settings (key, value, description) values
  ('pilot_blocked_mondays', '["2026-12-21","2026-12-28"]', 'Mondays a pilot never starts on (holiday pause)'),
  ('pilot_lead_days', '3', 'A pilot starts on the first free Monday at least this many days away')
on conflict (key) do nothing;

-- Plan page events (spec 10.3 tracking). Written only through track_plan_event.
create table if not exists public.plan_events (
  id          bigint generated always as identity primary key,
  founder_id  uuid references public.founders(id) on delete cascade,
  slug        text not null,
  session     text not null,                 -- random id per page load
  kind        text not null check (kind in ('open','leave','copy','button')),
  detail      text,                          -- which button or which piece was copied
  seconds     int,                           -- time on page (visible), sent with 'leave'
  scroll_pct  int,                           -- deepest scroll, sent with 'leave'
  owner       boolean not null default false, -- Abhinav's own visits, never counted
  at          timestamptz not null default now()
);
create index if not exists plan_events_founder_idx on public.plan_events (founder_id, at);
alter table public.plan_events enable row level security;
grant select, insert, update, delete on public.plan_events to service_role;
grant usage, select on all sequences in schema public to service_role;

-- The next Monday a pilot can start: at least lead days away (IST), not blocked,
-- and with fewer than max_new_pilots_per_week paid, unrefunded pilots.
create or replace function public.pilot_next_start()
returns date
language plpgsql stable security definer set search_path = public
as $$
declare
  lead int := coalesce((select (value #>> '{}')::int from settings where key = 'pilot_lead_days'), 3);
  cap int := coalesce((select (value #>> '{}')::int from settings where key = 'max_new_pilots_per_week'), 2);
  blocked jsonb := coalesce((select value from settings where key = 'pilot_blocked_mondays'), '[]'::jsonb);
  d date := (now() at time zone 'Asia/Kolkata')::date + lead;
begin
  d := d + ((8 - extract(isodow from d)::int) % 7);   -- next Monday on or after d
  for i in 1..60 loop
    if not blocked ? to_char(d, 'YYYY-MM-DD')
       and (select count(*) from pilots p where p.start_monday = d and not p.refunded and not p.is_test) < cap then
      return d;
    end if;
    d := d + 7;
  end loop;
  return d;
end $$;

-- Everything a plan page shows, for one founder. Nothing else leaves the database.
create or replace function public.plan_page(p_slug text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'slug', f.slug,
    'first_name', f.first_name,
    'company', f.company,
    'yc_batch', f.yc_batch,
    'group', f.founder_group,
    'plan', f.assets -> 'plan',
    'topics', f.assets -> 'topics',
    'audience', f.assets -> 'audience',
    'video_ideas', f.assets -> 'video_ideas',
    'posts', f.assets -> 'posts',
    'start', public.pilot_next_start(),
    'booking_link', (select value #>> '{}' from settings where key = 'booking_link')
  )
  from founders f
  where f.slug = p_slug
    and f.status not in ('held', 'do_not_contact')
    and f.assets ? 'plan'
$$;

-- Record a paid pilot. Called by the website's Stripe webhook with the writer token.
-- Safe to call twice for the same payment.
create or replace function public.record_pilot(
  p_token text, p_slug text, p_start date, p_payment_id text, p_email text, p_test boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  f founders%rowtype;
  pid uuid;
  cancelled int := 0;
  booking text := (select value #>> '{}' from settings where key = 'booking_link');
  who text;
begin
  if p_token is null or p_token <> (select value from app_secrets where name = 'pilot_writer_token') then
    raise exception 'not allowed';
  end if;
  if exists (select 1 from pilots where stripe_payment_id = p_payment_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  select * into f from founders where slug = p_slug;
  insert into pilots (founder_id, slug, paid_at, stripe_payment_id, start_monday, customer_email, is_test)
  values (f.id, p_slug, now(), p_payment_id, p_start, p_email, p_test)
  returning id into pid;

  if f.id is not null then
    update founders set status = 'pilot_paid' where id = f.id;
    update touches set status = 'cancelled'
      where founder_id = f.id and status in ('scheduled', 'ready');
    get diagnostics cancelled = row_count;
  end if;

  who := coalesce(nullif(trim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')), ''), p_email, p_slug);
  insert into alerts (kind, loud, text, founder_id, dedupe_key, is_test)
  values ('payment', true,
    (case when p_test then '[TEST] ' else '' end) ||
    'Pilot paid: ' || who || coalesce(' (' || f.company || ')', '') || ', $1,000. Starts Monday ' ||
    to_char(p_start, 'FMMonth FMDD') || '. They were sent to ' || coalesce(booking, 'the booking page') ||
    ' to book the Thursday recording hour.' ||
    case when cancelled = 1 then ' 1 outreach touch cancelled.' when cancelled > 1 then ' ' || cancelled || ' outreach touches cancelled.' else '' end,
    f.id, 'pilot:' || p_payment_id, p_test);

  return jsonb_build_object('ok', true, 'pilot_id', pid, 'founder', f.id is not null, 'cancelled', cancelled);
end $$;

-- One page event from a visitor's browser. Unknown slugs and floods are ignored.
create or replace function public.track_plan_event(
  p_slug text, p_session text, p_kind text, p_detail text default null,
  p_seconds int default null, p_scroll int default null, p_owner boolean default false)
returns void
language plpgsql security definer set search_path = public
as $$
declare fid uuid;
begin
  if p_kind not in ('open','leave','copy','button') or length(coalesce(p_session, '')) not between 8 and 64 then
    return;
  end if;
  select id into fid from founders where slug = p_slug;
  if fid is null then return; end if;
  if (select count(*) from plan_events where session = p_session) >= 100 then return; end if;
  insert into plan_events (founder_id, slug, session, kind, detail, seconds, scroll_pct, owner)
  values (fid, p_slug, p_session, p_kind, left(p_detail, 80),
          least(greatest(p_seconds, 0), 7200), least(greatest(p_scroll, 0), 100), coalesce(p_owner, false));
  if p_kind = 'open' and not coalesce(p_owner, false) then
    update founders set page_views = coalesce(page_views, 0) + 1, page_last_viewed = now() where id = fid;
  end if;
end $$;

revoke all on function public.pilot_next_start() from public;
revoke all on function public.plan_page(text) from public;
revoke all on function public.record_pilot(text, text, date, text, text, boolean) from public;
revoke all on function public.track_plan_event(text, text, text, text, int, int, boolean) from public;
grant execute on function public.pilot_next_start() to anon, service_role;
grant execute on function public.plan_page(text) to anon, service_role;
grant execute on function public.record_pilot(text, text, date, text, text, boolean) to anon, service_role;
grant execute on function public.track_plan_event(text, text, text, text, int, int, boolean) to anon, service_role;

-- A plan page for a founder past Demo Day refused to show because of a banned word.
-- Queues one alert per founder (dedupe), sent by the hourly check.
create or replace function public.plan_page_blocked(p_slug text, p_word text)
returns void
language plpgsql security definer set search_path = public
as $$
declare f founders%rowtype;
begin
  select * into f from founders where slug = p_slug;
  if f.id is null then return; end if;
  insert into alerts (kind, loud, text, founder_id, dedupe_key)
  values ('problem', false,
    'Plan page held for ' || coalesce(f.first_name, '') || coalesce(' (' || f.company || ')', '') ||
    ': it contains "' || left(coalesce(p_word, ''), 40) || '", which a founder past Demo Day must never see. The page shows "not available" until the wording is fixed.',
    f.id, 'plan_blocked:' || f.id)
  on conflict (dedupe_key) do nothing;
end $$;
revoke all on function public.plan_page_blocked(text, text) from public;
grant execute on function public.plan_page_blocked(text, text) to anon, service_role;
