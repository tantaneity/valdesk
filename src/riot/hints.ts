import type { CoachReport, MatchRow } from "./types";
import { formatPercent, formatSignedPercent } from "../format";

const MIN_AGENT_GAMES = 3;
const MIN_MAP_GAMES = 5;
const WEAK_WIN_RATE = 0.42;
const STRONG_WIN_RATE = 0.58;
const AGENT_UPGRADE_MARGIN = 0.15;
const FIRST_DEATH_MARGIN = 1.3;
const TIERS_PER_RANK = 3;
const SMURF_TIER_GAP = 2 * TIERS_PER_RANK;
const HOT_STREAK_WINS = 4;
const MIN_COACH_MAP_ROUNDS = 40;
const NOTABLE_MAP_IMPACT = 0.02;

export interface Hint {
  tone: "good" | "warn";
  text: string;
}

export interface PlayerRead {
  label: string;
  isAlly: boolean;
  tier: number;
  peakTier: number;
  recentWins: number;
}

export interface HintContext {
  mapId: string;
  mapName: string;
  myAgentId: string | null;
  myMatches: MatchRow[];
  coach: CoachReport | null;
  players: PlayerRead[];
  agentName: (agentId: string) => string;
  rankName: (tier: number) => string;
}

interface AgentRecord {
  agentId: string;
  games: number;
  winRate: number;
}

const winRate = (matches: MatchRow[]) => matches.filter((match) => match.won).length / matches.length;

const firstDeathRate = (matches: MatchRow[]) =>
  matches.reduce((total, match) => total + match.firstDeaths, 0) /
  Math.max(1, matches.reduce((total, match) => total + match.roundsPlayed, 0));

function agentRecords(matches: MatchRow[]): AgentRecord[] {
  const byAgent = new Map<string, MatchRow[]>();
  for (const match of matches) byAgent.set(match.agentId, [...(byAgent.get(match.agentId) ?? []), match]);
  return [...byAgent]
    .filter(([, games]) => games.length >= MIN_AGENT_GAMES)
    .map(([agentId, games]) => ({ agentId, games: games.length, winRate: winRate(games) }))
    .sort((left, right) => right.winRate - left.winRate);
}

function mapHints({ mapId, mapName, myAgentId, myMatches, agentName }: HintContext): Hint[] {
  const onMap = myMatches.filter((match) => match.mapId === mapId);
  const hints: Hint[] = [];
  const agents = agentRecords(onMap);
  const best = agents[0];
  const current = agents.find((record) => record.agentId === myAgentId);
  if (best && current && best.winRate - current.winRate >= AGENT_UPGRADE_MARGIN) {
    hints.push({
      tone: "warn",
      text: `${agentName(current.agentId)} wins ${formatPercent(current.winRate)} for you on ${mapName}, ${agentName(best.agentId)} wins ${formatPercent(best.winRate)} over ${best.games} games.`,
    });
  } else if (best && best.winRate >= STRONG_WIN_RATE) {
    hints.push({
      tone: "good",
      text: `Your best here is ${agentName(best.agentId)}: ${formatPercent(best.winRate)} won over ${best.games} games.`,
    });
  }
  if (onMap.length < MIN_MAP_GAMES) return hints;
  const mapWinRate = winRate(onMap);
  if (mapWinRate <= WEAK_WIN_RATE)
    hints.push({ tone: "warn", text: `${mapName} is a weak map for you: ${formatPercent(mapWinRate)} won over ${onMap.length} games.` });
  if (mapWinRate >= STRONG_WIN_RATE)
    hints.push({ tone: "good", text: `${mapName} suits you: ${formatPercent(mapWinRate)} won over ${onMap.length} games.` });
  if (firstDeathRate(onMap) >= firstDeathRate(myMatches) * FIRST_DEATH_MARGIN)
    hints.push({
      tone: "warn",
      text: `You die first on ${mapName} far more than elsewhere. Let someone else open, play for the trade.`,
    });
  return hints;
}

function coachHints({ coach, mapId, mapName }: HintContext): Hint[] {
  const slice = coach?.impact?.maps.find((candidate) => candidate.key === mapId);
  if (!slice || slice.rounds < MIN_COACH_MAP_ROUNDS || Math.abs(slice.perRound) < NOTABLE_MAP_IMPACT) return [];
  const value = formatSignedPercent(slice.perRound);
  return [
    slice.perRound < 0
      ? { tone: "warn", text: `The coach model has you at ${value} win chance per round on ${mapName}. Trade-first role here, let others open.` }
      : { tone: "good", text: `The coach model has you at ${value} win chance per round on ${mapName}. You can take the duels here.` },
  ];
}

const averageTier = (players: PlayerRead[]) => {
  const ranked = players.filter((player) => player.tier > 0);
  return ranked.length === 0 ? null : ranked.reduce((total, player) => total + player.tier, 0) / ranked.length;
};

function opponentHints({ players, rankName }: HintContext): Hint[] {
  const enemies = players.filter((player) => !player.isAlly);
  if (enemies.length === 0) return [];
  const hints: Hint[] = [];
  const allyTier = averageTier(players.filter((player) => player.isAlly));
  const enemyTier = averageTier(enemies);
  if (allyTier !== null && enemyTier !== null) {
    const gap = enemyTier - allyTier;
    if (gap >= TIERS_PER_RANK)
      hints.push({ tone: "warn", text: "They outrank your team by a rank or more. Stick together, trade, skip dry peeks." });
    if (gap <= -TIERS_PER_RANK)
      hints.push({ tone: "good", text: "Your team outranks them. Take map control early and force their mistakes." });
  }
  for (const enemy of enemies) {
    if (enemy.peakTier - enemy.tier >= SMURF_TIER_GAP && enemy.tier > 0)
      hints.push({
        tone: "warn",
        text: `${enemy.label} peaked ${rankName(enemy.peakTier)} and plays well under it. Expect them to win duels, don't take them alone.`,
      });
    if (enemy.recentWins >= HOT_STREAK_WINS)
      hints.push({ tone: "warn", text: `${enemy.label} has won ${enemy.recentWins} of their last 5. Respect them early.` });
  }
  return hints;
}

export function buildHints(context: HintContext): Hint[] {
  return [...mapHints(context), ...coachHints(context), ...opponentHints(context)];
}
