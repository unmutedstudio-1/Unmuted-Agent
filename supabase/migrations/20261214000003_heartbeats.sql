-- Build step 1: proof the scheduler runs. The heartbeat task only writes here.
create table public.heartbeats (
  id          bigint generated always as identity primary key,
  task        text not null,
  run_id      text,
  trigger     text,           -- 'schedule' or 'manual'
  ran_at      timestamptz not null default now(),
  note        text
);
create index heartbeats_ran_idx on public.heartbeats (ran_at desc);
alter table public.heartbeats enable row level security;
