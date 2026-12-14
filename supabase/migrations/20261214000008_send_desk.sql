-- Step 3: Send Desk (spec 7). Abhinav does every LinkedIn and X action himself;
-- the desk only copies text, opens the page and logs what he did.
alter table public.touches
  add column if not exists is_test      boolean not null default false,  -- test queue rows, never counted
  add column if not exists rolled_count int not null default 0,          -- 7.6: roll once, day 1 dropped on second roll
  add column if not exists undo_until   timestamptz;                     -- 7.4: U undoes within 30 seconds

create index if not exists touches_desk_idx on public.touches (channel, status, due_date);

-- One row per key press on the desk, so every Done/Skip is auditable (7.6).
create table if not exists public.desk_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  touch_id   uuid references public.touches(id) on delete set null,
  founder_id uuid references public.founders(id) on delete set null,
  action     text not null check (action in ('done','skip','not_connected','replied','undo','opened')),
  detail     text,
  by_email   text not null
);
alter table public.desk_log enable row level security;
grant select, insert on public.desk_log to service_role;
grant usage, select on all sequences in schema public to service_role;

insert into public.settings (key, value, description) values
  ('owner_email', '"unmutedstudio.com@gmail.com"', 'The only account that can log in to the Send Desk and Settings.')
on conflict (key) do nothing;
