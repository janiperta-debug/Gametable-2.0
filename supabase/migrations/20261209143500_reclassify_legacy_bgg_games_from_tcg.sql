-- Correct legacy Databutton-era catalog classification.
--
-- During the 2025 migration/import period, BGG-backed game catalog rows were
-- incorrectly stored with category = 'trading_card'. They are ordinary BGG
-- game catalog entries; the current TCG collection is stored separately in
-- tcg_cards / tcg_collection.
--
-- Preserve game IDs, user_games ownership rows, and all foreign-key relations.
-- Leave the two manual, ownerless "Pikachu" placeholders for separate review.
UPDATE public.games
SET category = 'board_game'
WHERE category = 'trading_card'
  AND bgg_id IS NOT NULL;
