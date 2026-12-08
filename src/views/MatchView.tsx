import { useState } from "react";
import type { ReactNode } from "react";

import { AsyncContent, Card, Legend, QueueName, RankBadge, RankName, Tabs } from "../components/ui";
import { formatMatchDate, formatPercent, formatSigned } from "../format";
import { useAsync, useNavigator, useRiotClient } from "../hooks";
import { fetchAgentsById, fetchMapsByUrl } from "../riot/content";
import type { Agent, GameMap } from "../riot/content";
import type { Buy, Duel, MatchRow, PlayerName, RoundFacts } from "../riot/types";
import { EconomyChart } from "./EconomyChart";
import { NOT_APPLICABLE, StatCells } from "./MatchesView";

const REGULATION_HALF = 12;
const RESULT_LABELS: Record<string, string> = {
  Elimination: "Elim",
  Defuse: "Defuse",
  Detonate: "Spike",
  "": "Time",
};
const BUY_LABELS: Record<Buy, string> = { pistol: "P", eco: "E", half: "H", full: "F" };
const ROUND_LEGEND = [
  { swatch: "won", label: "Round won" },
  { swatch: "kill", label: "Kill" },
  { swatch: "death", label: "Death, faded if traded" },
  { swatch: "text", label: "P E H F: team buy, then enemy buy" },
] as const;
const DUEL_LEGEND = [
  { swatch: "ink", label: "Kills on them" },
  { swatch: "drop", label: "Deaths to them" },
] as const;
const MATCH_TABS = [
  { id: "scoreboard", label: "Scoreboard" },
  { id: "rounds", label: "Rounds" },
  { id: "economy", label: "Economy" },
  { id: "duels", label: "Duels" },
] as const;
type MatchTab = (typeof MATCH_TABS)[number]["id"];
const BUY_NAMES: Record<Buy, string> = { pistol: "pistol", eco: "eco", half: "half buy", full: "full buy" };

function describeRound(round: RoundFacts): string {
  const parts = [
    `Round ${round.number + 1}: ${round.won ? "won" : "lost"} by ${RESULT_LABELS[round.result] ?? round.result}`,
    round.side ? `on ${round.side}` : "",
    `${round.kills} kill${round.kills === 1 ? "" : "s"}`,
    round.died ? (round.traded ? "died, traded" : "died") : "survived",
    round.clutchOpponents ? `1v${round.clutchOpponents} clutch ${round.won ? "won" : "lost"}` : "",
    `${BUY_NAMES[round.teamBuy]} vs ${BUY_NAMES[round.enemyBuy]}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

function RoundCell({ round }: { round: RoundFacts }) {
  return (
    <div className={round.won ? "round won" : "round"} title={describeRound(round)}>
      <span className="round-number">{round.number + 1}</span>
      <span className="round-result">{RESULT_LABELS[round.result] ?? round.result}</span>
      <span className="round-kills">
        {Array.from({ length: round.kills }, (_, index) => (
          <i key={index} />
        ))}
        {round.died && <b className={round.traded ? "traded" : ""}>×</b>}
      </span>
      <span className="round-buy">
        {BUY_LABELS[round.teamBuy]}
        <span className="muted">{BUY_LABELS[round.enemyBuy]}</span>
      </span>
      {round.clutchOpponents && <span className="round-clutch">1v{round.clutchOpponents}</span>}
    </div>
  );
}

function RoundTimeline({ rounds }: { rounds: RoundFacts[] }) {
  if (rounds.length === 0) return null;
  const halves = Array.from({ length: Math.ceil(rounds.length / REGULATION_HALF) }, (_, index) =>
    rounds.slice(index * REGULATION_HALF, (index + 1) * REGULATION_HALF),
  );
  return (
    <Card title="Rounds">
      <div className="round-strip">
        {halves.map((half) => (
          <div key={half[0].number} className="round-half">
            <span className="label">{half[0].side ?? ""}</span>
            <div className="round-cells">
              {half.map((round) => (
                <RoundCell key={round.number} round={round} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <Legend items={ROUND_LEGEND} />
    </Card>
  );
}

interface TeamTableProps {
  players: MatchRow[];
  names: Map<string, PlayerName>;
  agentsById: Map<string, Agent>;
  focusPuuid: string;
  ownPuuid: string;
  kastByPuuid: Map<string, number>;
}

function PlayerCell({ agent, name, isOwn }: { agent: Agent | undefined; name: PlayerName | undefined; isOwn: boolean }) {
  return (
    <span className="agent-cell">
      {agent && <img src={agent.displayIconSmall} alt={agent.displayName} title={agent.displayName} />}
      <span className="player-name">
        {name?.gameName || agent?.displayName || "Unknown"}
        {name?.tagLine && <span className="tag">#{name.tagLine}</span>}
      </span>
      {isOwn && <span className="you-tag">you</span>}
    </span>
  );
}

interface DuelsCardProps {
  duels: Duel[];
  players: MatchRow[];
  names: Map<string, PlayerName>;
  agentsById: Map<string, Agent>;
}

function DuelsCard({ duels, players, names, agentsById }: DuelsCardProps) {
  const navigator = useNavigator();
  const most = Math.max(1, ...duels.map((duel) => Math.max(duel.kills, duel.deaths)));
  return (
    <Card title="Duels">
      <div className="duel-list">
        {duels.map((duel) => {
          const opponent = players.find((player) => player.puuid === duel.opponent);
          const net = duel.kills - duel.deaths;
          return (
            <button
              key={duel.opponent}
              className="duel-row clickable"
              onClick={() => navigator.open({ kind: "player", puuid: duel.opponent })}
            >
              <PlayerCell
                agent={opponent ? agentsById.get(opponent.agentId) : undefined}
                name={names.get(duel.opponent)}
                isOwn={false}
              />
              <div className="duel-bars">
                <span className="duel-deaths" style={{ width: `${(duel.deaths / most) * 100}%` }} />
                <span className="duel-kills" style={{ width: `${(duel.kills / most) * 100}%` }} />
              </div>
              <span>
                {duel.kills} – {duel.deaths}
              </span>
              <strong className={net > 0 ? "gain" : net < 0 ? "drop" : "muted"}>{formatSigned(net)}</strong>
            </button>
          );
        })}
      </div>
      <Legend items={DUEL_LEGEND} />
    </Card>
  );
}

function teamLabel(players: MatchRow[], focusPuuid: string, ownPuuid: string): string {
  if (!players.some((player) => player.puuid === focusPuuid)) return "Opponents";
  return focusPuuid === ownPuuid ? "Your team" : "Their team";
}

function TeamTable({ players, names, agentsById, focusPuuid, ownPuuid, kastByPuuid }: TeamTableProps) {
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
            <th>KAST</th>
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
                  <PlayerCell agent={agent} name={name} isOwn={player.puuid === ownPuuid} />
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
                <td>{kastByPuuid.has(player.puuid) ? formatPercent(kastByPuuid.get(player.puuid) ?? 0) : NOT_APPLICABLE}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

interface MatchHeroProps {
  focus: MatchRow;
  map: GameMap | undefined;
  agent: Agent | undefined;
  isOwn: boolean;
}

function MatchHero({ focus, map, agent, isOwn }: MatchHeroProps) {
  const isDraw = focus.roundsWon === focus.roundsLost;
  const outcome = isDraw ? "Draw" : focus.won ? "Victory" : "Defeat";
  return (
    <section className={`hero match-hero ${isDraw ? "call-pistol" : focus.won ? "call-full" : "call-force"}`}>
      {map && <img className="hero-map" src={map.splash} alt="" />}
      <div className="hero-content">
        <div className="hero-meta">
          <span>{map?.displayName ?? "Unknown map"}</span>
          <span className="muted">·</span>
          <QueueName queueId={focus.queueId} />
          <span className="muted">· {formatMatchDate(focus.startedAt)}</span>
        </div>
        <div className="live-call">
          <div className="live-score">
            <b className="gain">{focus.roundsWon}</b>
            <i>:</i>
            <b className="drop">{focus.roundsLost}</b>
          </div>
          <div className="live-call-text">
            <span className="label">{isOwn ? "Your game" : "Their game"}</span>
            <strong>{outcome}</strong>
            <p className="match-hero-line">
              {agent && <img src={agent.displayIconSmall} alt={agent.displayName} />}
              <span>
                {agent?.displayName ?? "Unknown agent"} · {focus.kills} / {focus.deaths} / {focus.assists}
              </span>
              {focus.rrEarned !== null && (
                <span className={focus.rrEarned >= 0 ? "gain" : "drop"}>{formatSigned(focus.rrEarned)} RR</span>
              )}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function MatchTabs({ tabs, children }: { tabs: readonly { id: MatchTab; label: string }[]; children: (tab: MatchTab) => ReactNode }) {
  const [active, setActive] = useState<MatchTab>("scoreboard");
  return (
    <>
      <Tabs options={tabs} active={active} onChange={setActive} />
      <div className="stack tab-panel" key={active}>
        {children(active)}
      </div>
    </>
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
    if (players.length === 0) return [players, mapsByUrl, agentsById, new Map(), null] as const;
    const [names, rounds] = await Promise.all([
      client.getNames(players.map((player) => player.puuid)),
      client.getMatchRounds(matchId, focusPuuid),
    ]);
    return [players, mapsByUrl, agentsById, names, rounds] as const;
  }, [client, matchId, focusPuuid]);

  return (
    <AsyncContent state={scoreboard} skeletonRows={10}>
      {([players, mapsByUrl, agentsById, names, rounds]) => {
        if (players.length === 0 || !rounds) return <p className="empty-note">This match is not in the database yet.</p>;
        const [first] = players;
        const kastByPuuid = new Map(
          first.roundsPlayed > 1 ? rounds.kast.map((entry) => [entry.puuid, entry.kast] as const) : [],
        );
        const focus = players.find((player) => player.puuid === focusPuuid) ?? first;
        const hasRounds = first.roundsPlayed > 1;
        const tabs = MATCH_TABS.filter((tab) => tab.id === "scoreboard" || (hasRounds && (tab.id !== "duels" || rounds.duels.length > 0)));
        return (
          <div className="stack">
            <MatchHero
              focus={focus}
              map={mapsByUrl.get(first.mapId)}
              agent={agentsById.get(focus.agentId)}
              isOwn={focusPuuid === client.puuid}
            />
            <MatchTabs tabs={tabs}>
              {(tab) => {
                if (tab === "rounds") return <RoundTimeline rounds={rounds.rounds} />;
                if (tab === "economy") return <EconomyChart rounds={rounds.rounds} />;
                if (tab === "duels")
                  return <DuelsCard duels={rounds.duels} players={players} names={names} agentsById={agentsById} />;
                return splitTeams(players, focusPuuid).map((team) => (
                  <TeamTable
                    key={team[0].teamId}
                    players={team}
                    names={names}
                    agentsById={agentsById}
                    focusPuuid={focusPuuid}
                    ownPuuid={client.puuid}
                    kastByPuuid={kastByPuuid}
                  />
                ));
              }}
            </MatchTabs>
          </div>
        );
      }}
    </AsyncContent>
  );
}
