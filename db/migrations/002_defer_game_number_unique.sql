-- Leaguepedia can reorder the games of a match (N_GameInMatch swap) or rename
-- a GameId. Games are upserted one at a time, so the intermediate state of a
-- swap would violate (match_id, game_number). Deferring the check to commit
-- lets the ingestion transaction pass through it; the final state is still
-- unique.
alter table games drop constraint games_match_id_game_number_key;
alter table games
  add constraint games_match_id_game_number_key unique (match_id, game_number)
  deferrable initially deferred;
