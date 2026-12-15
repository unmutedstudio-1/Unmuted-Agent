-- The old app imported 265 founders but contacted only 69 (Abhinav, Dec 15). The 196 it never contacted
-- come off the full block. They stay blocked for LinkedIn only, because the old app also sent about 45
-- LinkedIn requests it never logged by name, and a second request would look careless.
alter table public.do_not_contact drop constraint if exists do_not_contact_scope_check;
alter table public.do_not_contact add constraint do_not_contact_scope_check check (scope in ('all','email','linkedin'));
update public.do_not_contact set scope = 'linkedin',
  note = note || '; never contacted, so blocked for LinkedIn only (Dec 15)'
 where reason = 'old_agent' and note like '%last contact none%' and scope = 'all';
