-- Normalized, versioned miniature game costs.
-- Catalog cost rows are public-read; writes are reserved for trusted import jobs.

create table if not exists public.mini_unit_cost_options (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.mini_units(id) on delete cascade,
  edition text not null,
  cost_type text not null
    check (cost_type in ('points', 'team_value', 'threat', 'credits', 'custom')),
  cost_value integer not null check (cost_value >= 0),
  cost_unit text not null,
  option_key text not null,
  model_count_min integer check (model_count_min is null or model_count_min > 0),
  model_count_max integer check (model_count_max is null or model_count_max > 0),
  selection_rules jsonb not null default '{}'::jsonb,
  source_name text not null,
  source_url text not null,
  source_version text not null,
  source_updated_at timestamptz,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    model_count_min is null
    or model_count_max is null
    or model_count_max >= model_count_min
  ),
  check (length(btrim(option_key)) > 0),
  check (length(btrim(edition)) > 0),
  check (length(btrim(source_version)) > 0)
);

create index if not exists mini_unit_cost_options_unit_current_idx
  on public.mini_unit_cost_options (unit_id, edition, cost_type)
  where is_current = true;

create index if not exists mini_unit_cost_options_source_version_idx
  on public.mini_unit_cost_options (source_name, source_version);

create unique index if not exists mini_unit_cost_options_current_key_idx
  on public.mini_unit_cost_options (unit_id, edition, cost_type, option_key)
  where is_current = true;

alter table public.mini_unit_cost_options enable row level security;

drop policy if exists "Anyone can read current miniature cost options"
  on public.mini_unit_cost_options;
create policy "Anyone can read current miniature cost options"
  on public.mini_unit_cost_options
  for select to public
  using (true);

grant select on public.mini_unit_cost_options to anon, authenticated;
revoke insert, update, delete on public.mini_unit_cost_options from anon, authenticated;

comment on table public.mini_unit_cost_options is
  'Versioned, source-attributed cost options for miniature game units. Import writes are service-role only.';
comment on column public.mini_unit_cost_options.option_key is
  'Stable source option identity within a unit, edition and cost type; distinguishes model-size and roster-tier variants.';
comment on column public.mini_unit_cost_options.selection_rules is
  'Structured game-specific conditions, such as duplicate-unit army tiers or faction restrictions.';
