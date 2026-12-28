import { formatPercent } from "../format.ts";
import type { RankedUpdate, SeasonResult } from "./types";

const NEW_ACCOUNT_LEVEL = 60;
const MIN_ACT_GAMES = 20;
const HIGH_WIN_RATE = 0.65;
const MIN_GAMES_PER_RESULT = 2;
const UNDERRANKED_RR_GAP = 5;

export interface SmurfSigns {
  accountLevel: number | null;
  history: RankedUpdate[];
  currentAct: SeasonResult | undefined;
}

export interface SmurfRead {
  label: "smurf?" | "underranked";
  reasons: string;
}

const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

function describeRrGap(history: RankedUpdate[]): string | null {
  const changes = history.map((game) => game.rankedRatingEarned);
  const gains = changes.filter((change) => change > 0);
  const losses = changes.filter((change) => change < 0);
  if (Math.min(gains.length, losses.length) < MIN_GAMES_PER_RESULT) return null;
  const gain = average(gains);
  const loss = -average(losses);
  if (gain - loss < UNDERRANKED_RR_GAP) return null;
  return `+${Math.round(gain)} RR for a win, −${Math.round(loss)} for a loss`;
}

function describeWinRate(act: SeasonResult | undefined): string | null {
  if (!act || act.games < MIN_ACT_GAMES || act.wins / act.games < HIGH_WIN_RATE) return null;
  return `${formatPercent(act.wins / act.games)} won over ${act.games} games this act`;
}

export function isNewAccount(accountLevel: number | null): boolean {
  return accountLevel !== null && accountLevel > 0 && accountLevel < NEW_ACCOUNT_LEVEL;
}

export function readSmurfSigns({ accountLevel, history, currentAct }: SmurfSigns): SmurfRead | null {
  const rrGap = describeRrGap(history);
  if (!isNewAccount(accountLevel)) return rrGap ? { label: "underranked", reasons: rrGap } : null;
  const strengths = [rrGap, describeWinRate(currentAct)].filter((sign) => sign !== null);
  if (strengths.length === 0) return null;
  return { label: "smurf?", reasons: [`level ${accountLevel}`, ...strengths].join(", ") };
}
