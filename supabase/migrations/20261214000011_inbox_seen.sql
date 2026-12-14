-- Gmail messages the reply watcher has already looked at, so a 2-minute poll never reads one twice
-- (most mail in a sending inbox is warm-up or noise and never becomes a reply row).
create table if not exists inbox_seen (
  mailbox text not null,
  message_id text not null,
  outcome text,
  seen_at timestamptz not null default now(),
  primary key (mailbox, message_id)
);
alter table inbox_seen enable row level security;
grant all on inbox_seen to service_role;
