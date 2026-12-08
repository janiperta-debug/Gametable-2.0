create table if not exists public.user_miniatures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  system_name text,
  faction_name text,
  unit_type text,
  model_count integer not null default 1 check (model_count > 0),
  points_total integer check (points_total is null or points_total >= 0),
  paint_status text not null default 'unpainted'
    check (paint_status in ('unpainted', 'primed', 'wip', 'battle_ready', 'parade_ready')),
  image_url text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists user_miniatures_user_created_idx
  on public.user_miniatures (user_id, created_at desc);

alter table public.user_miniatures enable row level security;

drop policy if exists "Users can view their own custom miniatures" on public.user_miniatures;
create policy "Users can view their own custom miniatures"
  on public.user_miniatures for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own custom miniatures" on public.user_miniatures;
create policy "Users can add their own custom miniatures"
  on public.user_miniatures for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own custom miniatures" on public.user_miniatures;
create policy "Users can update their own custom miniatures"
  on public.user_miniatures for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own custom miniatures" on public.user_miniatures;
create policy "Users can delete their own custom miniatures"
  on public.user_miniatures for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.user_miniatures to authenticated;
