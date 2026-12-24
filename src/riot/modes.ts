import { COMPETITIVE_QUEUE } from "../constants";
import type { MatchRow } from "./types";

export const ALL_MODES = "all";
const FREE_FOR_ALL_QUEUES = new Set(["deathmatch"]);
const FULL_BUY_QUEUES = new Set([COMPETITIVE_QUEUE, "unrated", "premier"]);

export interface ModeCount {
  queueId: string;
  games: number;
}

export function countModes(matches: MatchRow[]): ModeCount[] {
  const games = new Map<string, number>();
  for (const match of matches) games.set(match.queueId, (games.get(match.queueId) ?? 0) + 1);
  return [...games]
    .map(([queueId, count]) => ({ queueId, games: count }))
    .sort(
      (left, right) =>
        Number(right.queueId === COMPETITIVE_QUEUE) - Number(left.queueId === COMPETITIVE_QUEUE) ||
        right.games - left.games,
    );
}

export const inMode = (matches: MatchRow[], mode: string) =>
  mode === ALL_MODES ? matches : matches.filter((match) => match.queueId === mode);

export const isFreeForAll = (queueId: string) => FREE_FOR_ALL_QUEUES.has(queueId);
export const hasStandardEconomy = (queueId: string) => FULL_BUY_QUEUES.has(queueId);
