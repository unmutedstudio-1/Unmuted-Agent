-- Apply on the day the new website goes live, not before: the plan pages live until then print this date
-- as the Monday a pilot starts. After it, a pilot starts any day, at the onboarding call.
create or replace function public.pilot_next_start()
returns date
language sql stable security definer set search_path = public
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
revoke all on function public.pilot_next_start() from public;
grant execute on function public.pilot_next_start() to anon, service_role;
