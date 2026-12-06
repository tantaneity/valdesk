import { AsyncContent } from "../components/ui";
import { COMPETITIVE_QUEUE } from "../constants";
import { formatDecimal, formatMatchDate, formatPercent, formatQueue, formatSigned } from "../format";
import { useAsync, useRiotClient, useSync } from "../hooks";
import { fetchAgentsById, fetchMapsByUrl } from "../riot/content";
import type { Agent, GameMap } from "../riot/content";
import type { MatchRow } from "../riot/types";

const MATCH_LIMIT = 200;
const SINGLE_ROUND = 1;
const NOT_APPLICABLE = "·";

const perRound = (total: number, match: MatchRow) => (match.roundsPlayed > 0 ? total / match.roundsPlayed : 0);

function shotShare(headshots: number, bodyshots: number, legshots: number): number {
  const shots = headshots + bodyshots + legshots;
  return shots > 0 ? headshots / shots : 0;
}

function sum(matches: MatchRow[], pick: (match: MatchRow) => number): number {
  return matches.reduce((total, match) => total + pick(match), 0);
}

const winRate = (matches: MatchRow[]) => formatPercent(matches.filter((match) => match.won).length / matches.length);
const killDeathRatio = (matches: MatchRow[]) =>
  formatDecimal(sum(matches, (match) => match.kills) / Math.max(sum(matches, (match) => match.deaths), 1), 2);

function perRoundAverage(matches: MatchRow[], pick: (match: MatchRow) => number): string {
  return formatDecimal(sum(matches, pick) / Math.max(sum(matches, (match) => match.roundsPlayed), 1), 0);
}

function SummaryStrip({ matches }: { matches: MatchRow[] }) {
  const figures = [
    { label: "ranked games", value: String(matches.length) },
    { label: "win rate", value: winRate(matches) },
    { label: "k / d", value: killDeathRatio(matches) },
    { label: "acs", value: perRoundAverage(matches, (match) => match.score) },
    { label: "adr", value: perRoundAverage(matches, (match) => match.damage) },
    {
      label: "headshot",
      value: formatPercent(
        shotShare(
          sum(matches, (match) => match.headshots),
          sum(matches, (match) => match.bodyshots),
          sum(matches, (match) => match.legshots),
        ),
      ),
    },
  ];
  return (
    <div className="summary-strip">
      {figures.map((figure) => (
        <div key={figure.label}>
          <strong>{figure.value}</strong>
          <span className="label">{figure.label}</span>
        </div>
      ))}
    </div>
  );
}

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

function Breakdown({ title, rows }: { title: string; rows: BreakdownRow[] }) {
  const sorted = [...rows].sort((left, right) => right.matches.length - left.matches.length);
  return (
    <table className="match-table breakdown">
      <thead>
        <tr>
          <th>{title}</th>
          <th>Games</th>
          <th>Won</th>
          <th>ACS</th>
          <th>K / D</th>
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
            <td>{perRoundAverage(row.matches, (match) => match.score)}</td>
            <td>{killDeathRatio(row.matches)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface MatchLineProps {
  match: MatchRow;
  map: GameMap | undefined;
  agent: Agent | undefined;
}

function MatchLine({ match, map, agent }: MatchLineProps) {
  const isRoundBased = match.roundsPlayed > SINGLE_ROUND;
  const hasDamageData = isRoundBased && match.damage > 0;
  return (
    <tr>
      <td>
        {formatMatchDate(match.startedAt)}
        <div className="muted">{formatQueue(match.queueId)}</div>
      </td>
      <td className="map-cell">{map?.displayName ?? "Unknown"}</td>
      <td>
        <span className="agent-cell">
          {agent && <img src={agent.displayIconSmall} alt="" />}
          {agent?.displayName ?? ""}
        </span>
      </td>
      <td>
        <span className={match.won ? "result-mark win" : "result-mark"} />
        {isRoundBased ? `${match.roundsWon}–${match.roundsLost}` : match.won ? "Won" : "Lost"}
      </td>
      <td>
        {match.kills} / {match.deaths} / {match.assists}
      </td>
      <td>{isRoundBased ? formatDecimal(perRound(match.score, match), 0) : NOT_APPLICABLE}</td>
      <td>{hasDamageData ? formatDecimal(perRound(match.damage, match), 0) : NOT_APPLICABLE}</td>
      <td>{hasDamageData ? formatPercent(shotShare(match.headshots, match.bodyshots, match.legshots)) : NOT_APPLICABLE}</td>
      <td>{isRoundBased ? `${match.firstKills} / ${match.firstDeaths}` : NOT_APPLICABLE}</td>
      <td className={match.rrEarned === null ? "muted" : match.rrEarned >= 0 ? "gain" : "drop"}>
        {match.rrEarned === null ? NOT_APPLICABLE : formatSigned(match.rrEarned)}
      </td>
    </tr>
  );
}

interface RankedOverviewProps {
  matches: MatchRow[];
  mapsByUrl: Map<string, GameMap>;
  agentsById: Map<string, Agent>;
}

function RankedOverview({ matches, mapsByUrl, agentsById }: RankedOverviewProps) {
  if (matches.length === 0) return null;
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
    <>
      <SummaryStrip matches={matches} />
      <div className="columns breakdowns">
        <Breakdown title="Map" rows={byMap} />
        <Breakdown title="Agent" rows={byAgent} />
      </div>
    </>
  );
}

export function MatchesView() {
  const client = useRiotClient();
  const { dataVersion, isSyncing } = useSync();
  const matches = useAsync(
    () => Promise.all([client.getMatches(MATCH_LIMIT), fetchMapsByUrl(), fetchAgentsById()]),
    [client, dataVersion],
  );

  return (
    <AsyncContent state={matches} skeletonRows={6}>
      {([rows, mapsByUrl, agentsById]) =>
        rows.length === 0 ? (
          <p className="empty-note">
            {isSyncing ? "Pulling your match history…" : "No matches saved yet. Sync pulls your last hundred."}
          </p>
        ) : (
          <>
            <RankedOverview
              matches={rows.filter((match) => match.queueId === COMPETITIVE_QUEUE)}
              mapsByUrl={mapsByUrl}
              agentsById={agentsById}
            />
            <table className="match-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Map</th>
                  <th>Agent</th>
                  <th>Score</th>
                  <th>K / D / A</th>
                  <th>ACS</th>
                  <th>ADR</th>
                  <th>HS</th>
                  <th>FK / FD</th>
                  <th>RR</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((match) => (
                  <MatchLine
                    key={match.matchId}
                    match={match}
                    map={mapsByUrl.get(match.mapId)}
                    agent={agentsById.get(match.agentId)}
                  />
                ))}
              </tbody>
            </table>
          </>
        )
      }
    </AsyncContent>
  );
}
