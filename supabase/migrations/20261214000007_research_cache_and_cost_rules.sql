-- Cost rules (Dec 14): every Exa, Firecrawl and X API result is cached and never
-- fetched twice; per-founder caps on searches and pages; a per-founder cost target.
create table if not exists public.research_cache (
  key         text primary key,   -- e.g. "exa:search:<query>|<opts>", "page:<normalised url>", "x:user:<handle>"
  kind        text not null,
  value       jsonb not null,
  fetched_at  timestamptz not null default now()
);
alter table public.research_cache enable row level security;
grant select, insert, update on public.research_cache to service_role;

insert into public.settings (key, value, description) values
  ('cost_target_per_founder_usd', '0.20', 'Target average research and writing cost per founder. The hard cap is spend_cap_per_founder_usd.'),
  ('exa_max_searches_per_founder', '3', 'Most Exa searches one founder may use (cached results are free).'),
  ('exa_max_pages_per_founder', '4', 'Most pages read through Exa contents for one founder.'),
  ('firecrawl_max_pages_per_founder', '2', 'Most Firecrawl pages for one founder (only when Exa text is thin).')
on conflict (key) do nothing;
