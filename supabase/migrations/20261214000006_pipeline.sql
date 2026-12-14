-- Step 2: research and writing pipeline.
-- Extra founder columns the pipeline needs, a spend log for the per-founder
-- and per-night caps (spec section 6), and model names in settings.

alter table public.founders
  add column if not exists website         text,
  add column if not exists company_domain  text,
  add column if not exists yc_company_slug text,
  add column if not exists research        jsonb,   -- sources read, facts, quotes, meta
  add column if not exists checks          jsonb,   -- self-check results, both passes
  add column if not exists messages        jsonb,   -- every section 8 message, filled in and dated
  add column if not exists cost_usd        numeric not null default 0,
  add column if not exists researched_at   timestamptz;

create index if not exists founders_domain_idx on public.founders (company_domain);

create table if not exists public.spend_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  run_id      text,
  founder_id  uuid references public.founders(id) on delete set null,
  kind        text not null,      -- openrouter, exa, firecrawl, treg, x_api
  detail      text,
  usd         numeric not null
);
create index if not exists spend_log_at_idx on public.spend_log (at);
alter table public.spend_log enable row level security;
grant select, insert on public.spend_log to service_role;
grant usage, select on all sequences in schema public to service_role;

insert into public.settings (key, value, description) values
  ('model_research', '"anthropic/claude-haiku-5.5"',  'OpenRouter model for research and summaries (cheapest that passes the self-check).'),
  ('model_judge',    '"anthropic/claude-haiku-5.5"',  'OpenRouter model for the self-check judge pass.'),
  ('model_write',    '"anthropic/claude-sonnet-5.5"', 'OpenRouter model for the final writing only.'),
  ('exa_thin_chars', '800', 'Page text shorter than this from Exa is "thin": fetch it with Firecrawl instead.')
on conflict (key) do nothing;
