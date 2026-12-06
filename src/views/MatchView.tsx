import { AsyncContent, RankBadge, RankName } from "../components/ui";
import { formatMatchDate, formatQueue } from "../format";
import { useAsync, useNavigator, useRiotClient } from "../hooks";
import { fetchAgentsById, fetchMapsByUrl } from "../riot/content";
import type { Agent } from "../riot/content";
import type { MatchRow, PlayerName } from "../riot/types";
import { StatCells } from "./MatchesView";

interface TeamTableProps {
  players: MatchRow[];
  names: Map<string, PlayerName>;
  agentsById: Map<string, Agent>;
  focusPuuid: string;
  ownPuuid: string;
}

function teamLabel(players: MatchRow[], focusPuuid: string, ownPuuid: string): string {
  if (!players.some((player) => player.puuid === focusPuuid)) return "Opponents";
  return focusPuuid === ownPuuid ? "Your team" : "Their team";
}

function TeamTable({ players, names, agentsById, focusPuuid, ownPuuid }: TeamTableProps) {
  const navigator = useNavigator();
  const [first] = players;
  return (
    <section className="card">
      <header className="card-header">
        <h2>
          {first.won ? "Won" : "Lost"} · {first.roundsWon}
        </h2>
        <span className="muted">{teamLabel(players, focusPuuid, ownPuuid)}</span>
      </header>
      <table className="match-table scoreboard">
        <thead>
          <tr>
            <th>Player</th>
            <th>Rank</th>
            <th>K / D / A</th>
            <th>ACS</th>
            <th>ADR</th>
            <th>HS</th>
            <th>FK / FD</th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => {
            const agent = agentsById.get(player.agentId);
            const name = names.get(player.puuid);
            return (
              <tr
                key={player.puuid}
                className={player.puuid === focusPuuid ? "clickable is-focus" : "clickable"}
                onClick={() => navigator.open({ kind: "player", puuid: player.puuid })}
              >
                <td>
                  <span className="agent-cell">
                    {agent && <img src={agent.displayIconSmall} alt={agent.displayName} title={agent.displayName} />}
                    <span className="player-name">
                      {name?.gameName || agent?.displayName || "Unknown"}
                      {name?.tagLine && <span className="tag">#{name.tagLine}</span>}
                    </span>
                    {player.puuid === ownPuuid && <span className="you-tag">you</span>}
                  </span>
                </td>
                <td>
                  <span className="agent-cell">
                    <RankBadge tier={player.competitiveTier} size="small" />
                    <RankName tier={player.competitiveTier} />
                  </span>
                </td>
                <td>
                  {player.kills} / {player.deaths} / {player.assists}
                </td>
                <StatCells match={player} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function splitTeams(players: MatchRow[], focusPuuid: string): MatchRow[][] {
  const focusTeam = players.find((player) => player.puuid === focusPuuid)?.teamId;
  const teams = new Map<string, MatchRow[]>();
  for (const player of players) {
    teams.set(player.teamId, [...(teams.get(player.teamId) ?? []), player]);
  }
  return [...teams.values()].sort((left) => (left[0].teamId === focusTeam ? -1 : 1));
}

export function MatchView({ matchId, focusPuuid }: { matchId: string; focusPuuid: string }) {
  const client = useRiotClient();
  const scoreboard = useAsync(async () => {
    const [players, mapsByUrl, agentsById] = await Promise.all([
      client.getScoreboard(matchId),
      fetchMapsByUrl(),
      fetchAgentsById(),
    ]);
    const names = players.length > 0 ? await client.getNames(players.map((player) => player.puuid)) : new Map();
    return [players, mapsByUrl, agentsById, names] as const;
  }, [client, matchId]);

  return (
    <AsyncContent state={scoreboard} skeletonRows={10}>
      {([players, mapsByUrl, agentsById, names]) => {
        if (players.length === 0) return <p className="empty-note">This match is not in the database yet.</p>;
        const [first] = players;
        return (
          <div className="stack">
            <p className="match-heading">
              <strong>{mapsByUrl.get(first.mapId)?.displayName ?? "Unknown map"}</strong>
              <span className="muted">
                {formatQueue(first.queueId)} · {formatMatchDate(first.startedAt)}
              </span>
            </p>
            {splitTeams(players, focusPuuid).map((team) => (
              <TeamTable
                key={team[0].teamId}
                players={team}
                names={names}
                agentsById={agentsById}
                focusPuuid={focusPuuid}
                ownPuuid={client.puuid}
              />
            ))}
          </div>
        );
      }}
    </AsyncContent>
  );
}
