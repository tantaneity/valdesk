import type { Figure } from "../components/ui";
import { formatPercent } from "../format";
import type { MatchKast, MatchRow, RoundStats, Tally } from "./types";

const BIG_ROUND_KILLS = 3;

export const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
export const tallyOf = (tallies: Tally[], key: string) => tallies.find((tally) => tally.key === key);

export function duelFigures(stats: RoundStats): Figure[] {
  const myKill = tallyOf(stats.openings, "myKill")?.rounds ?? 0;
  const myDeath = tallyOf(stats.openings, "myDeath")?.rounds ?? 0;
  return [
    {
      label: "KAST",
      value: formatPercent(share(stats.kastRounds, stats.rounds)),
      hint: "rounds with a kill, assist, survival or trade",
    },
    {
      label: "deaths traded",
      value: formatPercent(share(stats.tradedDeaths, stats.deaths)),
      hint: "a teammate killed your killer within 5 s",
    },
    {
      label: "opening duels",
      value: formatPercent(share(myKill, myKill + myDeath)),
      hint: `first kill against first death: ${myKill} won, ${myDeath} lost`,
    },
  ];
}

export function clutchFigure(stats: RoundStats): Figure {
  const attempts = stats.clutches.reduce((total, tally) => total + tally.rounds, 0);
  const won = stats.clutches.reduce((total, tally) => total + tally.won, 0);
  return { label: "clutches won", value: `${won} / ${attempts}`, hint: "last alive with enemies standing" };
}

export function bigRoundsFigure(stats: RoundStats): Figure {
  const rounds = stats.multikills
    .filter((tally) => Number(tally.key) >= BIG_ROUND_KILLS)
    .reduce((total, tally) => total + tally.rounds, 0);
  return { label: "3K+ rounds", value: String(rounds), hint: "rounds with three or more kills" };
}

export function kastOf(matches: MatchRow[], kastByMatch: Map<string, MatchKast>): number | null {
  const known = matches.flatMap((match) => kastByMatch.get(match.matchId) ?? []);
  const rounds = known.reduce((total, entry) => total + entry.rounds, 0);
  return rounds > 0 ? known.reduce((total, entry) => total + entry.kastRounds, 0) / rounds : null;
}
