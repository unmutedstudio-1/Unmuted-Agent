-- Free mailbox warm-up (Abhinav, Dec 15). From Dec 16 the sending mailboxes send short, natural,
-- plain-text emails to each other and to abhinav@unmutedstudio.com, and reply to some of them.
-- 2 a day per mailbox on Dec 16, about 10 a day by Dec 31, then held at 10.
-- Warm-up ignores the mailbox "paused" flag: that flag is for founder email only. Warm-up never
-- emails anyone outside the addresses below.

create table if not exists warmup_log (
  id bigserial primary key,
  day date not null,                               -- the IST day it belongs to
  kind text not null check (kind in ('new', 'reply')),
  from_mailbox text not null,
  to_address text not null,
  subject text,
  body text,
  gmail_id text,
  thread_id text,
  rfc_message_id text,
  reply_to_id bigint references warmup_log(id) on delete set null,
  sent_at timestamptz,
  error text,
  placement text check (placement in ('inbox', 'spam', 'missing')),  -- where it landed
  rescued boolean not null default false,          -- moved from spam to inbox and marked Not spam
  rescue_error text,
  checked_at timestamptz
);
create index if not exists warmup_log_day on warmup_log (day);

alter table warmup_log enable row level security;
grant select, insert, update, delete on warmup_log to service_role;
grant usage, select on sequence warmup_log_id_seq to service_role;

insert into settings (key, value, description) values
  ('warmup_paused', 'false', 'Mailbox warm-up switch. Separate from email_paused, which is for founders.'),
  ('warmup_start', '"2026-12-16"', 'First warm-up day (2 emails per mailbox).'),
  ('warmup_full_date', '"2026-12-31"', 'Day the ramp reaches the target.'),
  ('warmup_target_per_day', '10', 'New warm-up emails per mailbox per day once ramped.'),
  ('warmup_reply_share', '0.4', 'Share of warm-up emails that get a reply.'),
  ('warmup_extra_recipients', '["abhinav@unmutedstudio.com"]', 'Warm-up recipients besides the sending mailboxes. Own Workspace addresses only.')
on conflict (key) do nothing;
