-- Not-now rechecks (8.8, Abhinav Dec 16): the drafted check-back shown on Today on the recheck date.
alter table public.founders add column if not exists recheck_draft text;
