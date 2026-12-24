import { useState } from "react";

import { AsyncContent, Figures, ModePicker, QueueName, TabSections } from "../components/ui";
import { ALL_SAVED_MATCHES, STAT_TIPS } from "../constants";
import { formatDecimal, formatMatchDate, formatPercent, formatSigned } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { fetchAgentsById, fetchMapsByUrl } from "../riot/content";
import type { Agent, GameMap } from "../riot/content";
import { ALL_MODES, countModes, inMode, isFreeForAll } from "../riot/modes";
import { bigRoundsFigure, clutchFigure, duelFigures, kastOf } from "../riot/roundFigures";
import type { MatchKast, MatchRow, RoundStats } from "../riot/types";

const ROWS_PER_PAGE = 100;
const SINGLE_ROUND = 1;
const SUMMARY_FIGURES = 6;
const MS_PER_HOUR = 3_600_000;
export const NOT_APPLICABLE = "·";
const HISTORY_TABS = [
  { id: "history", label: "History" },
  { id: "breakdown", label: "Maps & agents" },
] as const;

export const isRoundBased = (match: MatchRow) => match.roundsPlayed > SINGLE_ROUND;
export const hasDamageData = (match: MatchRow) => isRoundBased(match) && match.damage > 0;

export const perRound = (total: number, match: MatchRow) => (match.roundsPlayed > 0 ? total / match.roundsPlayed : 0);

export function shotShare(headshots: number, bodyshots: number, legshots: number): number {
  const shots = headshots + bodyshots + legshots;
  return shots > 0 ? headshots / shots : 0;
}

function sum(matches: MatchRow[], pick: (match: MatchRow) => number): number {
  return matches.reduce((total, match) => total + pick(match), 0);
}

function winRate(matches: MatchRow[]): string {
  const teamGames = matches.filter((match) => !isFreeForAll(match.queueId));
  const counted = teamGames.length > 0 ? teamGames : matches;
  return formatPercent(counted.filter((match) => match.won).length / counted.length);
}
const killDeathRatio = (matches: MatchRow[]) =>
  formatDecimal(sum(matches, (match) => match.kills) / Math.max(sum(matches, (match) => match.deaths), 1), 2);

function perRoundAverage(matches: MatchRow[], pick: (match: MatchRow) => number): string {
  return formatDecimal(sum(matches, pick) / Math.max(sum(matches, (match) => match.roundsPlayed), 1), 0);
}

const perGame = (matches: MatchRow[], pick: (match: MatchRow) => number) =>
  formatDecimal(sum(matches, pick) / Math.max(matches.length, 1), 1);
const hoursPlayed = (matches: MatchRow[]) => `${formatDecimal(sum(matches, (match) => match.lengthMs) / MS_PER_HOUR, 1)}h`;

function summaryFigures(matches: MatchRow[]) {
  const isRounds = matches.every(isRoundBased);
  const hasDamage = matches.every(hasDamageData);
  const hits = matches.filter((match) => match.headshots + match.bodyshots + match.legshots > 0);
  return [
    { label: "games", value: String(matches.length) },
    { label: matches.every((match) => isFreeForAll(match.queueId)) ? "1st place" : "win rate", value: winRate(matches) },
    { label: "k / d", value: killDeathRatio(matches) },
    ...(isRounds ? [{ label: "acs", value: perRoundAverage(matches, (match) => match.score) }] : []),
    ...(hasDamage ? [{ label: "adr", value: perRoundAverage(matches, (match) => match.damage) }] : []),
    ...(hits.length > 0
      ? [
          {
            label: "headshot",
            value: formatPercent(
              shotShare(
                sum(hits, (match) => match.headshots),
                sum(hits, (match) => match.bodyshots),
                sum(hits, (match) => match.legshots),
              ),
            ),
          },
        ]
      : []),
    { label: "kills a game", value: perGame(matches, (match) => match.kills) },
    { label: "deaths a game", value: perGame(matches, (match) => match.deaths) },
    { label: "time played", value: hoursPlayed(matches) },
  ].slice(0, SUMMARY_FIGURES);
}

export function SummaryStrip({ matches }: { matches: MatchRow[] }) {
  return <Figures figures={summaryFigures(matches)} />;
}

const LOADING_VALUE = "…";
const ROUND_FIGURE_LABELS = ["KAST", "deaths traded", "opening duels", "clutches won", "3K+ rounds"];

function roundFigures(stats: RoundStats | null) {
  if (!stats) return ROUND_FIGURE_LABELS.map((label) => ({ label, value: LOADING_VALUE }));
  return [...duelFigures(stats), clutchFigure(stats), bigRoundsFigure(stats)];
}

function lastFigure(matches: MatchRow[]) {
  const ranked = matches.filter((match) => match.rrEarned !== null);
  if (ranked.length === 0) return { label: "kills a game", value: perGame(matches, (match) => match.kills) };
  return {
    label: "RR gained",
    value: formatSigned(sum(ranked, (match) => match.rrEarned ?? 0)),
    hint: `over ${ranked.length} ranked games with a saved RR change`,
  };
}

function RoundSummary({ matches, stats }: { matches: MatchRow[]; stats: RoundStats | null }) {
  return (
    <div className="dense-figures">
      <Figures figures={[...summaryFigures(matches), ...roundFigures(stats), lastFigure(matches)]} />
    </div>
  );
}

const formatKast = (kast: number | null) => (kast === null ? NOT_APPLICABLE : formatPercent(kast));

interface BreakdownRow {
  key: string;
  label: string;
  icon: string | undefined;
  matches: MatchRow[];
}

function groupMatches(matches: MatchRow[], keyOf: (match: MatchRow) => string): Map<string, MatchRow[]> {
  const groups = new Map<string, MatchRow[]>();
  for (const match of matches) {
    const key = keyOf(match);
    groups.set(key, [...(groups.get(key) ?? []), match]);
  }
  return groups;
}

interface BreakdownProps {
  title: string;
  rows: BreakdownRow[];
  kastByMatch?: Map<string, MatchKast>;
}

function Breakdown({ title, rows, kastByMatch }: BreakdownProps) {
  const sorted = [...rows].sort((left, right) => right.matches.length - left.matches.length);
  const isRounds = rows.every((row) => row.matches.every(isRoundBased));
  return (
    <table className="match-table breakdown">
      <thead>
        <tr>
          <th>{title}</th>
          <th>Games</th>
          <th>Won</th>
          {isRounds ? <th data-tip={STAT_TIPS["ACS"]}>ACS</th> : <th data-tip="Average kills per game">Kills</th>}
          <th data-tip={STAT_TIPS["K / D"]}>K / D</th>
          {isRounds && kastByMatch && <th data-tip={STAT_TIPS["KAST"]}>KAST</th>}
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={row.key}>
            <td>
              <span className="agent-cell">
                {row.icon && <img src={row.icon} alt="" />}
                {row.label}
              </span>
            </td>
            <td>{row.matches.length}</td>
            <td>{winRate(row.matches)}</td>
            <td>
              {isRounds
                ? perRoundAverage(row.matches, (match) => match.score)
                : perGame(row.matches, (match) => match.kills)}
            </td>
            <td>{killDeathRatio(row.matches)}</td>
            {isRounds && kastByMatch && <td>{formatKast(kastOf(row.matches, kastByMatch))}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StatCells({ match }: { match: MatchRow }) {
  const roundBased = isRoundBased(match);
  const withDamage = hasDamageData(match);
  const hasHits = match.headshots + match.bodyshots + match.legshots > 0;
  return (
    <>
      <td>{roundBased ? formatDecimal(perRound(match.score, match), 0) : NOT_APPLICABLE}</td>
      <td>{withDamage ? formatDecimal(perRound(match.damage, match), 0) : NOT_APPLICABLE}</td>
      <td>{hasHits ? formatPercent(shotShare(match.headshots, match.bodyshots, match.legshots)) : NOT_APPLICABLE}</td>
      <td>{roundBased ? `${match.firstKills} / ${match.firstDeaths}` : NOT_APPLICABLE}</td>
    </>
  );
}

interface MatchLineProps {
  match: MatchRow;
  map: GameMap | undefined;
  agent: Agent | undefined;
  kast: number | null;
  onOpen: () => void;
}

function MatchLine({ match, map, agent, kast, onOpen }: MatchLineProps) {
  const roundBased = isRoundBased(match);
  return (
    <tr className={match.won ? "clickable is-win" : "clickable is-loss"} onClick={onOpen}>
      <td>
        <span className="history-map">
          {map && <img src={map.listViewIcon} alt="" />}
          <span>
            <strong>{map?.displayName ?? "Unknown"}</strong>
            <small className="muted">
              {formatMatchDate(match.startedAt)} · <QueueName queueId={match.queueId} />
            </small>
          </span>
        </span>
      </td>
      <td>
        <span className="agent-cell" data-tip={agent?.displayName}>
          {agent && <img src={agent.displayIconSmall} alt="" />}
          <span className="agent-name">{agent?.displayName ?? ""}</span>
        </span>
      </td>
      <td>
        <span className={match.won ? "history-score gain" : "history-score drop"}>
          {roundBased ? `${match.roundsWon}–${match.roundsLost}` : match.won ? "Won" : "Lost"}
        </span>
      </td>
      <td>
        {match.kills} / {match.deaths} / {match.assists}
      </td>
      <StatCells match={match} />
      <td>{roundBased ? formatKast(kast) : NOT_APPLICABLE}</td>
      <td className={match.rrEarned === null ? "muted" : match.rrEarned >= 0 ? "gain" : "drop"}>
        {match.rrEarned === null ? NOT_APPLICABLE : formatSigned(match.rrEarned)}
      </td>
    </tr>
  );
}

interface ModeOverviewProps {
  matches: MatchRow[];
  mapsByUrl: Map<string, GameMap>;
  agentsById: Map<string, Agent>;
  kastByMatch?: Map<string, MatchKast>;
}

export function ModeOverview({ matches, mapsByUrl, agentsById, kastByMatch }: ModeOverviewProps) {
  const byMap = [...groupMatches(matches, (match) => match.mapId)].map(([mapId, group]) => ({
    key: mapId,
    label: mapsByUrl.get(mapId)?.displayName ?? "Unknown",
    icon: undefined,
    matches: group,
  }));
  const byAgent = [...groupMatches(matches, (match) => match.agentId)].map(([agentId, group]) => ({
    key: agentId,
    label: agentsById.get(agentId)?.displayName ?? "Unknown",
    icon: agentsById.get(agentId)?.displayIconSmall,
    matches: group,
  }));
  return (
    <div className="columns">
      <section className="card">
        <Breakdown title="Map" rows={byMap} kastByMatch={kastByMatch} />
      </section>
      <section className="card">
        <Breakdown title="Agent" rows={byAgent} kastByMatch={kastByMatch} />
      </section>
    </div>
  );
}

export function MatchHistory({ puuid, emptyNote }: { puuid: string; emptyNote: string }) {
  const client = useRiotClient();
  const navigator = useNavigator();
  const { dataVersion } = useSync();
  const [mode, setMode] = useState(ALL_MODES);
  const [shownRows, setShownRows] = useState(ROWS_PER_PAGE);
  const changeMode = (next: string) => {
    setMode(next);
    setShownRows(ROWS_PER_PAGE);
  };
  const matches = useAsync(
    () => Promise.all([client.getMatches(ALL_SAVED_MATCHES, puuid), fetchMapsByUrl(), fetchAgentsById()]),
    [client, puuid, dataVersion],
  );

  const roundStats = useAsync(
    async () => ({ mode, stats: await client.getRoundStats(puuid, mode === ALL_MODES ? null : mode) }),
    [client, puuid, mode, dataVersion],
  );
  const stats = roundStats.data?.mode === mode ? roundStats.data.stats : null;
  const kastByMatch = new Map((stats?.matchKast ?? []).map((entry) => [entry.matchId, entry]));

  return (
    <AsyncContent state={matches} skeletonRows={6}>
      {([saved, mapsByUrl, agentsById]) => {
        const rows = inMode(saved, mode);
        const modes = countModes(saved);
        return rows.length === 0 ? (
          <p className="empty-note">{emptyNote}</p>
        ) : (
          <div className="stack">
            {modes.length > 1 && (
              <ModePicker modes={[{ queueId: ALL_MODES, games: saved.length }, ...modes]} active={mode} onChange={changeMode} />
            )}
            {rows.every(isRoundBased) ? <RoundSummary matches={rows} stats={stats} /> : <SummaryStrip matches={rows} />}
            {roundStats.error && <p className="error-text">Round stats failed to load: {roundStats.error}</p>}
            <TabSections options={HISTORY_TABS}>
              {(tab) =>
                tab === "breakdown" ? (
                  <ModeOverview matches={rows} mapsByUrl={mapsByUrl} agentsById={agentsById} kastByMatch={kastByMatch} />
                ) : (
                  <>
<table className="match-table history-table">
                    <thead>
                      <tr>
                        <th>Map</th>
                        <th>Agent</th>
                        <th>Score</th>
                        <th data-tip={STAT_TIPS["K / D / A"]}>K / D / A</th>
                        <th data-tip={STAT_TIPS["ACS"]}>ACS</th>
                        <th data-tip={STAT_TIPS["ADR"]}>ADR</th>
                        <th data-tip={STAT_TIPS["HS"]}>HS</th>
                        <th data-tip={STAT_TIPS["FK / FD"]}>FK / FD</th>
                        <th data-tip={STAT_TIPS["KAST"]}>KAST</th>
                        <th data-tip={STAT_TIPS["RR"]}>RR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, shownRows).map((match) => (
                        <MatchLine
                          key={match.matchId}
                          match={match}
                          map={mapsByUrl.get(match.mapId)}
                          agent={agentsById.get(match.agentId)}
                          kast={kastOf([match], kastByMatch)}
                          onOpen={() => navigator.open({ kind: "match", matchId: match.matchId, focusPuuid: puuid })}
                        />
                      ))}
                    </tbody>
                  </table>
                  {rows.length > shownRows && (
                    <button className="text-button" onClick={() => setShownRows(shownRows + ROWS_PER_PAGE)}>
                      Show older games
                    </button>
                  )}
                  </>
                )
              }
            </TabSections>
          </div>
        );
      }}
    </AsyncContent>
  );
}

export function MatchesView() {
  const client = useRiotClient();
  const { isSyncing } = useSync();
  return (
    <MatchHistory
      puuid={client.puuid}
      emptyNote={isSyncing ? "Pulling your match history…" : "No matches saved yet. Sync pulls your last hundred."}
    />
  );
}
