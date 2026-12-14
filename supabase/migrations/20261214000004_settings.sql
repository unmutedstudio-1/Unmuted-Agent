-- Spec sections 5.1 and 7.9: settings (every number in the spec, links,
-- the email 1 opener, kill switches) plus a log of every change.
-- Kill switches: every channel starts PAUSED. A paused channel queues; nothing is lost.

create table public.settings (
  key          text primary key,
  value        jsonb not null,
  description  text,
  updated_at   timestamptz not null default now(),
  updated_by   text not null default 'system'
);

create table public.settings_log (
  id          bigint generated always as identity primary key,
  key         text not null,
  old_value   jsonb,
  new_value   jsonb,
  changed_by  text not null,
  changed_at  timestamptz not null default now()
);

create or replace function public.log_settings_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.value is distinct from old.value then
      new.updated_at = now();
      insert into public.settings_log (key, old_value, new_value, changed_by)
      values (new.key, old.value, new.value, new.updated_by);
    end if;
  else
    insert into public.settings_log (key, old_value, new_value, changed_by)
    values (new.key, null, new.value, new.updated_by);
  end if;
  return new;
end $$;

create trigger settings_log_change before insert or update on public.settings
  for each row execute function public.log_settings_change();

alter table public.settings     enable row level security;
alter table public.settings_log enable row level security;

insert into public.settings (key, value, description) values
  -- Kill switches (all paused by default)
  ('pause_everything',          'false', 'Global switch: stops all email, posting and Send Desk queues. Replies are still watched. Each channel below is also paused on its own.'),
  ('email_paused',              'true',  'Email sending kill switch. Off (paused) until Abhinav turns it on.'),
  ('send_desk_paused',          'true',  'Send Desk queue kill switch.'),
  ('content_paused',            'true',  'Content engine kill switch. Stays paused until auto-posting is off in the current app.'),
  ('email1_opener',             'null',  'Email sending stays off until Abhinav sets this to "media_team" himself (open item 1).'),
  ('linkedin_notes_enabled',    'false', 'Only with LinkedIn Premium.'),

  -- Offer (section 2) and links (7.9)
  ('pilot_price_usd',           '1000',  'Two-week pilot price.'),
  ('monthly_price_usd',         '4000',  'Unmuted 90 monthly price, for 90 days then month to month.'),
  ('second_founder_monthly_usd','1500',  'Second founder at the same company, per month.'),
  ('max_new_pilots_per_week',   '2',     'Pilots start on Mondays.'),
  ('new_founders_per_month',    '"3 to 4"', 'Capacity wording used on plan pages.'),
  ('stripe_payment_link',       'null',  'Set by Abhinav.'),
  ('booking_link',              'null',  'Cal.com or booking link, set by Abhinav.'),
  ('money_goal_monthly_usd',    '10000', 'Today page money target.'),

  -- Batches and sequence (4.1, 4.2)
  ('batch_size',                '20',    'New founders per batch.'),
  ('batch_start_weekdays',      '["mon","tue","wed","thu"]', 'Friday starts no new batch.'),
  ('sequence_working_days',     '10',    'Each batch runs 10 working days.'),
  ('touch_days',                '{"li_request":1,"x_follow":1,"email_1":2,"li_message":3,"li_message_retry":7,"email_2":5,"x_dm":6,"email_3":10}', 'Working-day offsets per touch.'),

  -- Daily caps (7.6, 7.9). The agent never raises these on its own.
  ('cap_linkedin_requests',     '20',    'LinkedIn requests per day.'),
  ('cap_x_follows',             '20',    'X follows per day.'),
  ('cap_x_dms',                 '10',    'X DMs per day, only to founders who follow back or engaged.'),
  ('send_desk_rollover_limit',  '1',     'Unfinished actions roll to tomorrow once; day 1 actions rolling twice are dropped.'),

  -- Schedule, IST (4.4, 9.3, 12)
  ('timezone',                  '"Asia/Kolkata"', 'All schedule times below are IST.'),
  ('overnight_window',          '{"start":"01:00","end":"06:00"}', 'Pick, research, write, self-check, build pages.'),
  ('morning_ping_time',         '"09:30"', 'Telegram morning ping.'),
  ('send_desk_ready_time',      '"15:30"', 'Send Desk queue built and phone pinged.'),
  ('email_send_window_ist',     '{"start":"17:30","end":"22:30"}', 'Due emails go out in this IST span.'),
  ('email_local_window',        '{"start":"07:00","end":"09:00"}', 'Each email lands in the founder''s own 7 to 9 AM.'),
  ('email_gap_minutes',         '{"min":2,"max":6}', 'Random gap between sends.'),
  ('reply_watch_every_minutes', '5',     'Reply watcher interval.'),
  ('day_close_time',            '"23:30"', 'Logs, missed touches carried, signals rescored.'),
  ('friday_report_time',        '"18:00"', 'Weekly report, Friday IST.'),
  ('alert_quiet_hours',         '{"start":"23:00","end":"08:00"}', 'Alerts held until 08:00 except payments.'),

  -- Calendar (4.5, 11.1)
  ('demo_day_w27',              '"2027-03-24"', 'YC W27 Demo Day.'),
  ('demo_day_f26',              '"2026-12-02"', 'YC F26 Demo Day (past).'),
  ('no_cold_email_window',      '{"start":"2026-12-21","end":"2027-01-01","resume":"2027-01-04"}', 'No cold emails; touches wait and go out from Jan 4 in order.'),
  ('first_emails_per_day_dec',  '20',    'Dec 14 to 18: at most 20 first emails a day from the one unmutedstudio.com mailbox.'),
  ('mailbox_warmup_ramp',       '[5,8,12,15]', 'Cold emails per mailbox per day, ramped over two weeks from Jan 4.'),
  ('email_total_daily_full',    '60',    'All mailboxes at full speed.'),

  -- Spend (6)
  ('spend_cap_per_founder_usd', '0.60',  'Stop and alert if hit.'),
  ('spend_cap_per_night_usd',   '15',    'Stop and alert if hit.'),

  -- Self-check (6.1)
  ('judge_pass_score',          '4',     'LLM judge pass mark, out of 5.'),
  ('email1_max_words',          '160',   ''),
  ('linkedin_note_max_chars',   '200',   ''),
  ('dm_max_chars',              '280',   ''),
  ('held_alert_ratio',          '0.25',  'Friday report flags when more than 1 in 4 founders are held.'),

  -- Deliverability (10.5)
  ('bounce_pause_daily_pct',    '2',     'Auto-pause a mailbox above this bounce rate in a day.'),
  ('bounce_pause_7d_pct',       '3',     'Auto-pause a mailbox above this bounce rate over 7 days.'),
  ('spam_rate_pause_pct',       '0.1',   'Auto-pause all email at or above this Postmaster spam rate.'),

  -- Signals and plan pages (6.2, 10.1)
  ('signal_max_age_days',       '14',    'Signals older than this stop counting.'),
  ('plan_page_warm_views',      '2',     'Opens without reply that move email 3 and make a warm signal.'),
  ('plan_page_alert_views_day', '3',     'Opens in one day that trigger an alert.'),
  ('not_now_recheck',           '{"w27_weeks_before_demo_day":6,"after_demo_day_weeks":8}', ''),

  -- Learning loop (10.4)
  ('experiment_min_per_arm',    '100',   'Founders per version before a winner is declared.'),
  ('experiment_measure_days',   '10',    'Working days after email 1 when replies are counted.'),

  -- Content (13)
  ('x_posts_per_day',           '{"min":4,"max":5}', ''),
  ('linkedin_posts_per_day',    '1',     ''),
  ('linkedin_slot_lead_magnet', '"12:30"', 'Mon, Wed, Fri.'),
  ('linkedin_slot_other',       '"19:30"', 'Other days.'),
  ('lead_magnet_days',          '["mon","wed","fri"]', ''),
  ('linkedin_post_chars',       '{"min":1300,"max":2200}', 'Normal LinkedIn posts.');
