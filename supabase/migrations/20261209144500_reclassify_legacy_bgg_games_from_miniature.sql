-- Databutton-era BGG catalog entries were incorrectly classified as
-- miniatures. The actual miniature collection is backed by the dedicated
-- miniature catalog/ownership tables, not BGG-backed rows in public.games.
-- Reclassify BGG-backed entries as board games while preserving all IDs,
-- user_games ownership records, and dependent references.
UPDATE public.games
SET category = 'board_game'
WHERE category = 'miniature'
  AND bgg_id IS NOT NULL;
