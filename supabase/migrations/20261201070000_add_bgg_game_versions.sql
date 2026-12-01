-- Store BGG editions separately from base board-game records and link the
-- exact selected edition to the user's owned copy.
create table if not exists public.game_versions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  source text not null check (source in ('bgg')),
  external_id text not null,
  name text,
  year integer,
  publisher text,
  language text,
  thumbnail_url text,
  image_url text,
  source_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, external_id)
);
create index if not exists game_versions_game_id_idx on public.game_versions(game_id);
alter table public.user_games add column if not exists game_version_id uuid references public.game_versions(id) on delete set null;
alter table public.collection_import_items add column if not exists selected_version_id text;
alter table public.game_versions enable row level security;
drop policy if exists game_versions_owned_read on public.game_versions;
create policy game_versions_owned_read on public.game_versions
  for select to authenticated
  using (exists (
    select 1 from public.user_games ug
     where ug.game_version_id = game_versions.id and ug.user_id = (select auth.uid())
  ));

create or replace function public.commit_collection_import_item(
  p_item_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item public.collection_import_items%rowtype;
  v_batch public.collection_import_batches%rowtype;
  v_existing_commit public.collection_import_commits%rowtype;
  v_candidate public.collection_import_candidates%rowtype;
  v_quantity integer;
  v_ownership_id uuid;
  v_card_id uuid;
  v_unit_id uuid;
  v_game_id uuid;
  v_game_version_id uuid;
  v_version jsonb;
  v_bgg_version_id text;
  v_game public.games%rowtype;
  v_result jsonb;
  v_external_source text;
  v_external_id text;
  v_source_url text;
  v_details jsonb;
begin
  select * into v_item
    from public.collection_import_items
   where id = p_item_id
   for update;

  if not found then raise exception 'Import item not found'; end if;

  select * into v_batch
    from public.collection_import_batches
   where id = v_item.batch_id;

  if not found or v_batch.user_id <> p_user_id then
    raise exception 'Import item not found';
  end if;

  select * into v_existing_commit
    from public.collection_import_commits
   where item_id = p_item_id;

  if found then
    return jsonb_build_object(
      'success', true, 'alreadyCommitted', true,
      'ownershipRecordId', v_existing_commit.ownership_record_id,
      'result', v_existing_commit.result_data
    );
  end if;

  if v_batch.status not in ('review', 'committing') then
    raise exception 'Import batch is not ready to commit';
  end if;
  if v_item.status <> 'accepted' or v_item.resolved_catalog_id is null then
    raise exception 'Import item has not been accepted';
  end if;

  v_quantity := greatest(1, coalesce((v_item.parsed_data ->> 'quantity')::integer, 1));

  if v_batch.category = 'tcg' then
    if not exists (
      select 1 from public.collection_import_candidates c
       where c.item_id = v_item.id and c.catalog_id = v_item.resolved_catalog_id
         and c.catalog_source = 'tcg_cards'
    ) then raise exception 'Selected TCG catalog match is invalid'; end if;

    v_card_id := v_item.resolved_catalog_id::uuid;
    select id into v_ownership_id from public.tcg_collection
     where user_id = p_user_id and card_id = v_card_id
       and condition = 'near_mint' and foil = false
     order by added_at asc limit 1 for update;

    if v_ownership_id is not null then
      update public.tcg_collection set quantity = coalesce(quantity, 0) + v_quantity
       where id = v_ownership_id;
    else
      insert into public.tcg_collection (user_id, card_id, quantity)
      values (p_user_id, v_card_id, v_quantity) returning id into v_ownership_id;
    end if;
    v_result := jsonb_build_object('category', 'tcg', 'cardId', v_card_id, 'quantityAdded', v_quantity);

  elsif v_batch.category = 'miniatures' then
    if not exists (
      select 1 from public.collection_import_candidates c
       where c.item_id = v_item.id and c.catalog_id = v_item.resolved_catalog_id
         and c.catalog_source = 'mini_units'
    ) then raise exception 'Selected miniature catalog match is invalid'; end if;

    v_unit_id := v_item.resolved_catalog_id::uuid;
    insert into public.mini_army_units (
      user_id, unit_id, model_count, points_total, owned, paint_status,
      army_id, custom_name, upgrades, is_warlord
    )
    select p_user_id, u.id, v_quantity, coalesce(u.base_points, 0), true,
      'unpainted', null, null, null, false
      from public.mini_units u where u.id = v_unit_id
      returning id into v_ownership_id;
    if v_ownership_id is null then raise exception 'Miniature catalog unit not found'; end if;
    v_result := jsonb_build_object('category', 'miniatures', 'unitId', v_unit_id, 'modelCountAdded', v_quantity);

  elsif v_batch.category in ('board_game', 'rpg') then
    select * into v_candidate
      from public.collection_import_candidates c
     where c.item_id = v_item.id
       and c.catalog_id = v_item.resolved_catalog_id
       and c.catalog_source = 'games';

    if not found then raise exception 'Selected game catalog match is invalid'; end if;

    v_game_id := v_item.resolved_catalog_id::uuid;
    select * into v_game from public.games g where g.id = v_game_id for update;
    if not found or v_game.category <> v_batch.category then
      raise exception 'Selected catalog product has the wrong category';
    end if;

    v_game_version_id := null;
    if v_batch.category = 'board_game' and v_item.selected_version_id is not null then
      v_bgg_version_id := v_item.selected_version_id;
      select value into v_version
        from jsonb_array_elements(coalesce(v_candidate.candidate_data -> 'versions', '[]'::jsonb))
       where value ->> 'id' = v_bgg_version_id
       limit 1;
      if v_version is null then raise exception 'Selected BGG edition is not part of this candidate'; end if;

      insert into public.game_versions (
        game_id, source, external_id, name, year, publisher, language,
        thumbnail_url, image_url, source_data
      ) values (
        v_game_id, 'bgg', v_bgg_version_id,
        nullif(v_version ->> 'name', ''),
        nullif(v_version ->> 'year', '')::integer,
        nullif(v_version ->> 'publisher', ''),
        nullif(v_version ->> 'language', ''),
        nullif(v_version ->> 'thumbnail', ''),
        nullif(v_version ->> 'image', ''),
        v_version
      )
      on conflict (source, external_id) do update set
        game_id = excluded.game_id,
        name = coalesce(excluded.name, public.game_versions.name),
        year = coalesce(excluded.year, public.game_versions.year),
        publisher = coalesce(excluded.publisher, public.game_versions.publisher),
        language = coalesce(excluded.language, public.game_versions.language),
        thumbnail_url = coalesce(excluded.thumbnail_url, public.game_versions.thumbnail_url),
        image_url = coalesce(excluded.image_url, public.game_versions.image_url),
        source_data = excluded.source_data
      returning id into v_game_version_id;
    end if;

    select id into v_ownership_id from public.user_games
     where user_id = p_user_id and game_id = v_game_id
       and game_version_id is not distinct from v_game_version_id
     order by created_at asc
     limit 1 for update;

    if v_ownership_id is null then
      insert into public.user_games (user_id, game_id, game_version_id, status, play_count)
      values (p_user_id, v_game_id, v_game_version_id, 'owned', 0)
      returning id into v_ownership_id;
    else
      update public.user_games set status = 'owned'
       where id = v_ownership_id and status = 'wishlist';
    end if;

    if v_batch.category = 'rpg' then
      v_external_source := nullif(v_candidate.candidate_data ->> 'externalSource', '');
      v_external_id := nullif(v_candidate.candidate_data ->> 'externalId', '');
      v_source_url := nullif(v_candidate.candidate_data ->> 'sourceUrl', '');

      if v_external_source is not null and v_external_id is not null then
        if v_external_source not in ('rpggeek', 'grimoirecodexdb', 'google_books') then
          raise exception 'Unsupported RPG external identifier source';
        end if;
        insert into public.game_external_ids (game_id, source, external_id, source_url)
        values (v_game_id, v_external_source, v_external_id, v_source_url)
        on conflict (source, external_id) do nothing;

        if not exists (
          select 1 from public.game_external_ids
           where game_id = v_game_id and source = v_external_source
             and external_id = v_external_id
        ) then raise exception 'RPG external identifier is already linked to another product'; end if;
      end if;

      v_details := coalesce(v_candidate.candidate_data -> 'productDetails', '{}'::jsonb);
      if jsonb_typeof(v_details) = 'object' and v_details <> '{}'::jsonb then
        insert into public.rpg_product_details (
          game_id, subtitle, product_type, edition, language, publisher,
          isbn_10, isbn_13, page_count, physical_format, release_date,
          authors, illustrators, series_name, original_title, dimensions, metadata
        ) values (
          v_game_id,
          nullif(v_details ->> 'subtitle', ''),
          nullif(v_details ->> 'product_type', ''),
          nullif(v_details ->> 'edition', ''),
          nullif(v_details ->> 'language', ''),
          nullif(v_details ->> 'publisher', ''),
          nullif(v_details ->> 'isbn_10', ''),
          nullif(v_details ->> 'isbn_13', ''),
          nullif(v_details ->> 'page_count', '')::integer,
          nullif(v_details ->> 'physical_format', ''),
          nullif(v_details ->> 'release_date', '')::date,
          coalesce(array(select jsonb_array_elements_text(v_details -> 'authors')), '{}'),
          coalesce(array(select jsonb_array_elements_text(v_details -> 'illustrators')), '{}'),
          nullif(v_details ->> 'series_name', ''),
          nullif(v_details ->> 'original_title', ''),
          coalesce(v_details -> 'dimensions', '{}'::jsonb),
          coalesce(v_details -> 'metadata', '{}'::jsonb)
        )
        on conflict (game_id) do update set
          subtitle = coalesce(excluded.subtitle, public.rpg_product_details.subtitle),
          product_type = coalesce(excluded.product_type, public.rpg_product_details.product_type),
          edition = coalesce(excluded.edition, public.rpg_product_details.edition),
          language = coalesce(excluded.language, public.rpg_product_details.language),
          publisher = coalesce(excluded.publisher, public.rpg_product_details.publisher),
          isbn_10 = coalesce(excluded.isbn_10, public.rpg_product_details.isbn_10),
          isbn_13 = coalesce(excluded.isbn_13, public.rpg_product_details.isbn_13),
          page_count = coalesce(excluded.page_count, public.rpg_product_details.page_count),
          physical_format = coalesce(excluded.physical_format, public.rpg_product_details.physical_format),
          release_date = coalesce(excluded.release_date, public.rpg_product_details.release_date),
          authors = case when cardinality(excluded.authors) > 0 then excluded.authors else public.rpg_product_details.authors end,
          illustrators = case when cardinality(excluded.illustrators) > 0 then excluded.illustrators else public.rpg_product_details.illustrators end,
          series_name = coalesce(excluded.series_name, public.rpg_product_details.series_name),
          original_title = coalesce(excluded.original_title, public.rpg_product_details.original_title),
          dimensions = case when excluded.dimensions <> '{}'::jsonb then excluded.dimensions else public.rpg_product_details.dimensions end,
          metadata = public.rpg_product_details.metadata || excluded.metadata,
          updated_at = now();
      end if;
    end if;

    v_result := jsonb_build_object(
      'category', v_batch.category, 'gameId', v_game_id,
      'ownershipRecordId', v_ownership_id,
      'gameVersionId', v_game_version_id,
      'bggVersionId', v_bgg_version_id
    );

  else
    raise exception 'Unsupported import category';
  end if;

  insert into public.collection_import_commits (
    item_id, user_id, category, ownership_record_id, result_data
  ) values (p_item_id, p_user_id, v_batch.category, v_ownership_id, v_result);

  update public.collection_import_items
     set status = 'imported', error_message = null, updated_at = now()
   where id = p_item_id;

  return jsonb_build_object(
    'success', true, 'alreadyCommitted', false,
    'ownershipRecordId', v_ownership_id, 'result', v_result
  );
end;
$$;

revoke all on function public.commit_collection_import_item(uuid, uuid) from public, anon, authenticated;
grant execute on function public.commit_collection_import_item(uuid, uuid) to service_role;
