-- Structured metadata for individual RPG books and products.
-- The shared games table remains the canonical product/collection record.
-- RPG-specific fields live here so other game categories stay unaffected.

create table public.rpg_product_details (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,

  subtitle text,
  product_type text,
  edition text,
  language text,
  publisher text,
  isbn_10 text,
  isbn_13 text,
  page_count integer,
  physical_format text,
  release_date date,
  authors text[] not null default '{}',
  illustrators text[] not null default '{}',
  series_name text,
  original_title text,
  dimensions jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint rpg_product_details_game_id_key unique (game_id),
  constraint rpg_product_details_page_count_positive
    check (page_count is null or page_count > 0),
  constraint rpg_product_details_isbn_10_not_empty
    check (isbn_10 is null or btrim(isbn_10) <> ''),
  constraint rpg_product_details_isbn_13_not_empty
    check (isbn_13 is null or btrim(isbn_13) <> '')
);

create index rpg_product_details_isbn_10_idx
  on public.rpg_product_details (isbn_10)
  where isbn_10 is not null;

create index rpg_product_details_isbn_13_idx
  on public.rpg_product_details (isbn_13)
  where isbn_13 is not null;

create index rpg_product_details_product_type_idx
  on public.rpg_product_details (product_type)
  where product_type is not null;

alter table public.rpg_product_details enable row level security;

grant select on public.rpg_product_details to anon, authenticated;
grant insert, update on public.rpg_product_details to authenticated;
grant all on public.rpg_product_details to service_role;

create policy "Anyone can view RPG product details"
  on public.rpg_product_details
  for select
  to anon, authenticated
  using (true);

create policy "Users can add RPG details for games in their collection"
  on public.rpg_product_details
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.games g
      join public.user_games ug on ug.game_id = g.id
      where g.id = rpg_product_details.game_id
        and g.category = 'rpg'
        and ug.user_id = (select auth.uid())
    )
  );

create policy "Users can update RPG details for games in their collection"
  on public.rpg_product_details
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.games g
      join public.user_games ug on ug.game_id = g.id
      where g.id = rpg_product_details.game_id
        and g.category = 'rpg'
        and ug.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.games g
      join public.user_games ug on ug.game_id = g.id
      where g.id = rpg_product_details.game_id
        and g.category = 'rpg'
        and ug.user_id = (select auth.uid())
    )
  );
