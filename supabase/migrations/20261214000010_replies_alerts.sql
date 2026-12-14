-- Step 4: reply watcher and Telegram alerts (spec 9.1 to 9.3).

-- Replies: where each one came from, so the same email or notification is never handled twice,
-- and what the agent did with it.
alter table replies alter column founder_id drop not null;
alter table replies
  add column if not exists source text,             -- gmail | notification | desk | test
  add column if not exists source_id text,          -- Gmail message id, or a desk/test id
  add column if not exists mailbox text,
  add column if not exists from_address text,
  add column if not exists subject text,
  add column if not exists thread_url text,
  add column if not exists kind text not null default 'reply'
    check (kind in ('reply', 'out_of_office', 'bounce', 'auto_reply')),
  add column if not exists status_set text,         -- the founder status this reply led to
  add column if not exists processed_at timestamptz,
  add column if not exists is_test boolean not null default false;
create unique index if not exists replies_source_uidx on replies (source, source_id);  -- nulls stay distinct
create index if not exists replies_open_idx on replies (founder_id, handled_by_abhinav, received_at desc);

-- Telegram alerts: one row per alert. Held rows (23:00 to 08:00 IST) wait for hold_until.
-- dedupe_key makes "at most once per problem" hold.
create table if not exists alerts (
  id bigserial primary key,
  kind text not null,                -- reply_loud | reply_quiet | stop | payment | call | morning | problem | friday
  loud boolean not null default false,
  text text not null,
  buttons jsonb,
  founder_id uuid references founders(id) on delete set null,
  reply_id uuid references replies(id) on delete set null,
  dedupe_key text unique,
  hold_until timestamptz,
  sent_at timestamptz,
  telegram_message_id bigint,
  error text,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists alerts_pending_idx on alerts (sent_at, hold_until);

-- Telegram button presses (and anything else the bot receives), for the record.
create table if not exists telegram_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  founder_id uuid references founders(id) on delete set null,
  action text not null,
  detail text
);

alter table alerts enable row level security;
alter table telegram_log enable row level security;
grant all on alerts, telegram_log to service_role;
grant usage, select on sequence alerts_id_seq, telegram_log_id_seq to service_role;
