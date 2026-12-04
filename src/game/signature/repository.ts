/**
 * Signature champion per player (S1, ADR 0010).
 *
 * The signature champion of a player in a competition is the champion played
 * most in the competition's season; ties go to the champion of the most recent
 * game among the tied ones (`played_at`, then game id). Without games that
 * season the previous season of the same competition is used; without games
 * there either, the player is absent from the result. Read-only.
 */
import type { Db } from "../../esports/repository.ts";

export interface SignatureChampion {
  champion: string;
  games: number;
  /** The season the champion comes from (`season` or `season - 1`). */
  season: number;
}

export interface SignatureChampionsInput {
  competitionSlug: string;
  season: number;
  playerIds: readonly number[];
}

interface Row {
  playerId: number;
  season: number;
  champion: string;
  games: number;
}

/** One query for all players: best champion per (player, season) over `season` and `season - 1`. */
export async function signatureChampions(
  db: Db,
  input: SignatureChampionsInput,
): Promise<Map<number, SignatureChampion>> {
  const result = new Map<number, SignatureChampion>();
  if (input.playerIds.length === 0) return result;

  const rows = await db<Row[]>`
    with played as (
      select pgs.player_id, t.season, pgs.champion,
             row_number() over (
               partition by pgs.player_id, t.season
               order by g.played_at asc nulls first, g.id asc
             ) as recency
      from player_game_stats pgs
      join games g on g.id = pgs.game_id
      join matches m on m.id = g.match_id
      join tournaments t on t.id = m.tournament_id
      join competitions c on c.id = t.competition_id
      where c.slug = ${input.competitionSlug}
        and t.season in (${input.season}, ${input.season - 1})
        and pgs.player_id in ${db(input.playerIds)}
    )
    select distinct on (player_id, season)
           player_id as "playerId", season, champion, count(*)::int as games
    from played
    group by player_id, season, champion
    order by player_id, season, count(*) desc, max(recency) desc
  `;

  const previous = new Map<number, Row>();
  for (const row of rows) {
    if (row.season === input.season) {
      result.set(row.playerId, { champion: row.champion, games: row.games, season: row.season });
    } else {
      previous.set(row.playerId, row);
    }
  }
  for (const [playerId, row] of previous) {
    if (!result.has(playerId)) {
      result.set(playerId, { champion: row.champion, games: row.games, season: row.season });
    }
  }
  return result;
}
