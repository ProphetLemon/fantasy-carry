import type { GameConfig } from "../config.ts";
import type {
  Item,
  Lineup,
  LineupContext,
  LineupValidation,
  Role,
  Violation,
} from "./types.ts";

const ROLES: readonly Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];

/** Total cost of the present cards (coach included) plus their equipped items. */
export function lineupCost(lineup: Lineup, config: GameConfig): number {
  let total = 0;
  const add = (cardCost: number, items: readonly Item[]) => {
    total += cardCost;
    for (const item of items) total += config.itemCost[item.tier];
  };
  for (const role of ROLES) {
    const slot = lineup.slots[role];
    if (slot) add(config.cardCost[slot.card.tier], slot.items);
  }
  if (lineup.coach) add(config.cardCost[lineup.coach.card.tier], lineup.coach.items);
  return total;
}

function itemKey(item: Item): string {
  return JSON.stringify([item.tier, item.goal.stat, item.goal.op, item.goal.value]);
}

/** Pure lineup validation; returns every violation, never just the first. */
export function validateLineup(
  lineup: Lineup,
  context: LineupContext,
  config: GameConfig,
): LineupValidation {
  const violations: Violation[] = [];

  const checkItems = (slot: Role | "Coach", tier: keyof GameConfig["slotsPerTier"], items: readonly Item[]) => {
    const allowed = config.slotsPerTier[tier];
    if (items.length > allowed) {
      violations.push({
        code: "TOO_MANY_ITEMS",
        slot,
        message: `${slot}: ${items.length} items equipped but a ${tier} card has ${allowed} item slot(s)`,
      });
    }
    const seen = new Set<string>();
    let duplicated = false;
    for (const item of items) {
      const key = itemKey(item);
      if (seen.has(key)) duplicated = true;
      seen.add(key);
    }
    if (duplicated) {
      violations.push({
        code: "DUPLICATE_ITEM_ON_CARD",
        slot,
        message: `${slot}: the same item is equipped more than once on this card`,
      });
    }
  };

  const playersByTeam = new Map<number, number>();
  const seenPlayers = new Set<number>();

  for (const role of ROLES) {
    const slot = lineup.slots[role];
    if (!slot) {
      violations.push({ code: "MISSING_ROLE", slot: role, message: `No card selected for ${role}` });
      continue;
    }
    const { card } = slot;
    if (card.rosterRole !== role) {
      violations.push({
        code: "ROLE_MISMATCH",
        slot: role,
        message: `${role}: card has roster role ${card.rosterRole}`,
      });
    }
    if (seenPlayers.has(card.playerId)) {
      violations.push({
        code: "DUPLICATE_PLAYER",
        slot: role,
        message: `${role}: player ${card.playerId} is already in the lineup`,
      });
    }
    seenPlayers.add(card.playerId);
    playersByTeam.set(card.teamId, (playersByTeam.get(card.teamId) ?? 0) + 1);
    if (!context.teamsPlayingThisWeek.has(card.teamId)) {
      violations.push({
        code: "TEAM_NOT_PLAYING",
        slot: role,
        message: `${role}: team ${card.teamId} does not play this week`,
      });
    }
    checkItems(role, card.tier, slot.items);
  }

  if (!lineup.coach) {
    violations.push({ code: "MISSING_COACH", slot: "Coach", message: "No coach card selected" });
  } else {
    const { card, items } = lineup.coach;
    if (!context.teamsPlayingThisWeek.has(card.teamId)) {
      violations.push({
        code: "TEAM_NOT_PLAYING",
        slot: "Coach",
        message: `Coach: team ${card.teamId} does not play this week`,
      });
    }
    checkItems("Coach", card.tier, items);
  }

  const maxPerTeam =
    context.stage === "semifinals_or_later"
      ? config.maxPlayersPerTeam.semifinalsOrLater
      : config.maxPlayersPerTeam.regular;
  for (const [teamId, count] of playersByTeam) {
    if (count > maxPerTeam) {
      violations.push({
        code: "TOO_MANY_FROM_TEAM",
        message: `${count} players from team ${teamId}; at most ${maxPerTeam} allowed`,
      });
    }
  }

  const cost = lineupCost(lineup, config);
  if (cost > config.lineupCap) {
    violations.push({
      code: "OVER_COST_CAP",
      message: `Lineup costs ${cost}, above the cap of ${config.lineupCap}`,
    });
  }

  return violations.length === 0 ? { ok: true } : { ok: false, violations };
}
