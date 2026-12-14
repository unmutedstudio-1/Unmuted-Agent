-- Step 5: email sender and deliverability guard (spec 10.5 and 11).

-- Mailboxes are added in Settings. No secrets here: sending uses one Google service account with
-- domain-wide delegation (key in Trigger.dev's environment only).
alter table mailboxes
  add column if not exists from_name text not null default 'Abhinav',
  add column if not exists cold_start date,               -- first day of cold email: the 5/8/12/15 ramp counts from here
  add column if not exists auto_paused boolean not null default false,
  add column if not exists last_check_at timestamptz,
  add column if not exists last_check_error text,
  add column if not exists seed_status text,              -- inbox | spam | missing | null
  add column if not exists seed_checked_at timestamptz;

-- Emails 2 and 3 go from the same mailbox as email 1, in the same thread.
alter table touches
  add column if not exists from_mailbox text references mailboxes(address) on update cascade,
  add column if not exists rfc_message_id text;          -- the Message-ID header, for In-Reply-To / References

-- A bounce blocks email only; the founder carries on with LinkedIn and X.
alter table do_not_contact
  add column if not exists scope text not null default 'all' check (scope in ('all', 'email'));

-- treg results (Abhinav, Dec 14): valid -> email; catch_all and risky -> skip;
-- no status from treg -> unverified, emailed, and the bounce auto-pause guards it.
alter table founders drop constraint if exists founders_email_status_check;
alter table founders add constraint founders_email_status_check
  check (email_status in ('valid', 'unverified', 'catch_all', 'risky', 'invalid', 'none'));

-- Every email the agent sends (or tests), with its raw headers for checking.
create table if not exists email_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  touch_id uuid references touches(id) on delete set null,
  founder_id uuid references founders(id) on delete set null,
  mailbox text,
  to_address text not null,
  kind text not null,
  subject text,
  gmail_id text,
  thread_id text,
  rfc_message_id text,
  is_test boolean not null default false,
  error text
);
alter table email_log enable row level security;
grant all on email_log to service_role;
grant usage, select on sequence email_log_id_seq to service_role;

-- The subject sent with email 1 (emails 2 and 3 reuse it as "Re: ...").
alter table touches add column if not exists subject text;
