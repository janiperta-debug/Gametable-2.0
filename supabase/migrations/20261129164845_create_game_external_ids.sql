create table public.game_external_ids (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  source text not null,
  external_id text not null,
  source_url text,
  created_at timestamptz not null default now(),

  constraint game_external_ids_source_allowed
    check (source in ('rpggeek', 'grimoirecodexdb', 'google_books')),
  constraint game_external_ids_source_id_unique
    unique (source, external_id),
  constraint game_external_ids_game_source_unique
    unique (game_id, source),
  constraint game_external_ids_external_id_not_empty
    check (btrim(external_id) <> '')
);

create index game_external_ids_game_id_idx
  on public.game_external_ids (game_id);

alter table public.game_external_ids enable row level security;

grant select on public.game_external_ids to anon, authenticated;
grant insert on public.game_external_ids to authenticated;
grant all on public.game_external_ids to service_role;

create policy "Anyone can view game external ids"
  on public.game_external_ids
  for select
  to anon, authenticated
  using (true);

create policy "Users can add external ids for games in their collection"
  on public.game_external_ids
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.user_games ug
      where ug.game_id = game_external_ids.game_id
        and ug.user_id = (select auth.uid())
    )
  );
