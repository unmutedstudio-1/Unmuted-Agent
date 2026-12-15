-- Abhinav, Dec 15: the 196 founders the old app imported but never contacted are open on every channel,
-- LinkedIn included (he checks LinkedIn for a pending request himself before sending). Their rows stay as
-- a record with scope 'none', which blocks nothing.
alter table public.do_not_contact drop constraint if exists do_not_contact_scope_check;
alter table public.do_not_contact add constraint do_not_contact_scope_check check (scope in ('all','email','linkedin','none'));
update public.do_not_contact set scope = 'none',
  note = replace(note, 'blocked for LinkedIn only (Dec 15)', 'open on every channel (Dec 15)')
 where reason = 'old_agent' and scope = 'linkedin';
