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

function SummaryStrip({ matches }: { matches: MatchRow[] }) {
  if (matches.length === 0) return null;
  const rounds = sum(matches, (match) => match.roundsPlayed);
  const deaths = sum(matches, (match) => match.deaths);
  const figures = [
    { label: "ranked games", value: String(matches.length) },
    { label: "win rate", value: formatPercent(matches.filter((match) => match.won).length / matches.length) },
    { label: "k / d", value: formatDecimal(sum(matches, (match) => match.kills) / Math.max(deaths, 1), 2) },
    { label: "acs", value: formatDecimal(sum(matches, (match) => match.score) / Math.max(rounds, 1), 0) },
    { label: "adr", value: formatDecimal(sum(matches, (match) => match.damage) / Math.max(rounds, 1), 0) },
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

interface MatchLineProps {
  match: MatchRow;
  map: GameMap | undefined;
  agent: Agent | undefined;
}

function MatchLine({ match, map, agent }: MatchLineProps) {
  const isRoundBased = match.roundsPlayed > SINGLE_ROUND;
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
      <td>{isRoundBased ? formatDecimal(perRound(match.damage, match), 0) : NOT_APPLICABLE}</td>
      <td>{isRoundBased ? formatPercent(shotShare(match.headshots, match.bodyshots, match.legshots)) : NOT_APPLICABLE}</td>
      <td>{isRoundBased ? `${match.firstKills} / ${match.firstDeaths}` : NOT_APPLICABLE}</td>
      <td className={match.rrEarned === null ? "muted" : match.rrEarned >= 0 ? "gain" : "drop"}>
        {match.rrEarned === null ? NOT_APPLICABLE : formatSigned(match.rrEarned)}
      </td>
    </tr>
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
            <SummaryStrip matches={rows.filter((match) => match.queueId === COMPETITIVE_QUEUE)} />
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
