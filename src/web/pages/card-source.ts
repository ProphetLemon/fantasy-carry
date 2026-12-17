/** Loads what collection and pack cards need to be drawn: names, signature champions and the coach line. */
import type { FastifyRequest } from 'fastify';
import type { CardRef } from '../../collection/index.ts';
import { loadCoachSubtitles } from '../../game/staff/index.ts';
import type { CoachSubtitle } from '../../game/staff/index.ts';
import { loadCardArt } from './art.ts';
import type { CardSource } from './card-views.ts';
import type { PageKit } from './kit.ts';
import { loadCardCatalog } from './queries.ts';

/** Names, art and coach lines for `cards` of a competition's season. The coach line is the current week's. */
export async function loadCardSource(
  kit: PageKit,
  request: FastifyRequest,
  competitionSlug: string,
  season: number | null,
  cards: readonly CardRef[],
): Promise<CardSource> {
  const catalog = await loadCardCatalog(kit.db, competitionSlug);
  const teamIds = cards.flatMap((card) => (card.kind === 'coach' ? [card.teamId] : []));
  const week = teamIds.length > 0 ? await kit.currentWeek(competitionSlug) : null;
  const subtitles = week
    ? await loadCoachSubtitles(kit.db, { tournamentId: week.tournamentId, teamIds, at: week.lockAt ?? kit.now() })
    : new Map<number, CoachSubtitle>();
  // Head coaches' ids join the players' so their portraits load too (ADR 0013 amendment); cardViewOf
  // only ever takes the portrait of a head coach, so a coach without one keeps the logo/emblem.
  const headCoachIds = [...subtitles.values()].flatMap((subtitle) => (subtitle.kind === 'head' ? [subtitle.playerId] : []));
  const art = await loadCardArt(kit.db, kit.manifest, request.t, {
    competitionSlug,
    season,
    portraits: kit.portraits,
    playerIds: [...cards.flatMap((card) => (card.kind === 'player' ? [card.playerId] : [])), ...headCoachIds],
  });
  return { t: request.t, catalog, art, subtitles, logos: kit.logos };
}
