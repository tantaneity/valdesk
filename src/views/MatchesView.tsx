import { AsyncContent, Figures, QueueName, TabSections } from "../components/ui";
import { COMPETITIVE_QUEUE, STAT_TIPS } from "../constants";
import { formatDecimal, formatMatchDate, formatPercent, formatSigned } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { fetchAgentsById, fetchMapsByUrl } from "../riot/content";
import type { Agent, GameMap } from "../riot/content";
import type { MatchRow } from "../riot/types";

const MATCH_LIMIT = 200;
const SINGLE_ROUND = 1;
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
    <Figures figures={figures} />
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
          <th data-tip={STAT_TIPS["ACS"]}>ACS</th>
          <th data-tip={STAT_TIPS["K / D"]}>K / D</th>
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

export function StatCells({ match }: { match: MatchRow }) {
  const roundBased = isRoundBased(match);
  const withDamage = hasDamageData(match);
  return (
    <>
      <td>{roundBased ? formatDecimal(perRound(match.score, match), 0) : NOT_APPLICABLE}</td>
      <td>{withDamage ? formatDecimal(perRound(match.damage, match), 0) : NOT_APPLICABLE}</td>
      <td>{withDamage ? formatPercent(shotShare(match.headshots, match.bodyshots, match.legshots)) : NOT_APPLICABLE}</td>
      <td>{roundBased ? `${match.firstKills} / ${match.firstDeaths}` : NOT_APPLICABLE}</td>
    </>
  );
}

interface MatchLineProps {
  match: MatchRow;
  map: GameMap | undefined;
  agent: Agent | undefined;
  onOpen: () => void;
}

function MatchLine({ match, map, agent, onOpen }: MatchLineProps) {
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
        <Breakdown title="Map" rows={byMap} />
      </section>
      <section className="card">
        <Breakdown title="Agent" rows={byAgent} />
      </section>
    </div>
  );
}

export function MatchHistory({ puuid, emptyNote }: { puuid: string; emptyNote: string }) {
  const client = useRiotClient();
  const navigator = useNavigator();
  const { dataVersion } = useSync();
  const matches = useAsync(
    () => Promise.all([client.getMatches(MATCH_LIMIT, puuid), fetchMapsByUrl(), fetchAgentsById()]),
    [client, puuid, dataVersion],
  );

  return (
    <AsyncContent state={matches} skeletonRows={6}>
      {([rows, mapsByUrl, agentsById]) => {
        const ranked = rows.filter((match) => match.queueId === COMPETITIVE_QUEUE);
        return rows.length === 0 ? (
          <p className="empty-note">{emptyNote}</p>
        ) : (
          <div className="stack">
            {ranked.length > 0 && <SummaryStrip matches={ranked} />}
            <TabSections options={ranked.length > 0 ? HISTORY_TABS : HISTORY_TABS.slice(0, 1)}>
              {(tab) =>
                tab === "breakdown" ? (
                  <RankedOverview matches={ranked} mapsByUrl={mapsByUrl} agentsById={agentsById} />
                ) : (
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
                        <th data-tip={STAT_TIPS["RR"]}>RR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((match) => (
                        <MatchLine
                          key={match.matchId}
                          match={match}
                          map={mapsByUrl.get(match.mapId)}
                          agent={agentsById.get(match.agentId)}
                          onOpen={() => navigator.open({ kind: "match", matchId: match.matchId, focusPuuid: puuid })}
                        />
                      ))}
                    </tbody>
                  </table>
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
