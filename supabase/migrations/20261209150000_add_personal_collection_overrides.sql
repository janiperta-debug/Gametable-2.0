-- Keep collection-specific game details separate from the shared catalog.
alter table public.user_games
  add column if not exists personal_name text,
  add column if not exists personal_year integer,
  add column if not exists personal_min_players integer,
  add column if not exists personal_max_players integer,
  add column if not exists personal_min_playtime integer,
  add column if not exists personal_max_playtime integer,
  add column if not exists personal_description text;

alter table public.user_games
  add constraint user_games_personal_player_range_check
  check (
    (personal_min_players is null or personal_min_players >= 0)
    and (personal_max_players is null or personal_max_players >= 0)
    and (personal_min_players is null or personal_max_players is null or personal_min_players <= personal_max_players)
  );

alter table public.user_games
  add constraint user_games_personal_playtime_range_check
  check (
    (personal_min_playtime is null or personal_min_playtime >= 0)
    and (personal_max_playtime is null or personal_max_playtime >= 0)
    and (personal_min_playtime is null or personal_max_playtime is null or personal_min_playtime <= personal_max_playtime)
  );

-- Personal card artwork belongs to the ownership row, not tcg_cards.
alter table public.tcg_collection
  add column if not exists custom_image_url text;

-- Personal miniature artwork and notes belong to the owned army-unit row.
alter table public.mini_army_units
  add column if not exists custom_image_url text,
  add column if not exists notes text;
