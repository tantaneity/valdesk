import { useEffect, useState } from "react";

import {
  AsyncContent,
  Card,
  Icon,
  IconButton,
  PlayerCardArt,
  ProgressBar,
  QueueName,
  RankBadge,
  RankName,
} from "../components/ui";
import { WEEKLY_MISSION_TYPE } from "../constants";
import { formatNumber, formatPercent, formatTitleCase } from "../format";
import { useAsync, useNavigator, useRiotClient } from "../hooks";
import {
  fetchAgentsById,
  fetchCompetitiveTiers,
  fetchMapsByUrl,
  fetchMissionsById,
  fetchPlayerTitle,
  fetchSeasonsById,
} from "../riot/content";
import type { Agent } from "../riot/content";
import { readEconomy } from "../riot/economy";
import type { EconomyRead, RoundResult } from "../riot/economy";
import { buildHints } from "../riot/hints";
import type { RiotClient, LivePlayer, Party, PartyMember, PlayerName, RoundScore } from "../riot/types";

const LIVE_POLL_MS = 5000;
const FORM_GAMES = 5;
const HINT_MATCH_LIMIT = 500;

async function loadSnapshot(client: RiotClient, puuid: string) {
  const [history, seasons, seasonsById] = await Promise.all([
    client.getRankedHistory(puuid),
    client.getSeasons(puuid),
    fetchSeasonsById(),
  ]);
  const startOf = (seasonId: string) => Date.parse(seasonsById.get(seasonId)?.startTime ?? "") || 0;
  const currentAct = [...seasons].sort((left, right) => startOf(right.seasonId) - startOf(left.seasonId))[0];
  const peakTier = Math.max(0, ...seasons.map((season) => season.actRankTier));
  return { latest: history[0], form: history.slice(0, FORM_GAMES), currentAct, peakTier };
}

type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;

const snapshotCache = new Map<string, Promise<Snapshot>>();

function fetchSnapshot(client: RiotClient, puuid: string): Promise<Snapshot> {
  const cached = snapshotCache.get(puuid);
  if (cached) return cached;
  const pending = loadSnapshot(client, puuid);
  snapshotCache.set(puuid, pending);
  pending.catch(() => snapshotCache.delete(puuid));
  return pending;
}

function PlayerSnapshot({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const snapshot = useAsync(() => fetchSnapshot(client, puuid), [client, puuid]);

  if (snapshot.error)
    return (
      <td colSpan={4} className="error-text">
        {snapshot.error}
      </td>
    );
  if (!snapshot.data)
    return (
      <td colSpan={4} className="muted">
        Loading…
      </td>
    );
  const { latest, form, currentAct, peakTier } = snapshot.data;
  return (
    <>
      <td>
        <span className="agent-cell">
          <RankBadge tier={latest?.tierAfter ?? 0} size="small" />
          <RankName tier={latest?.tierAfter ?? 0} />
          {latest && <span className="muted">{latest.rankedRatingAfter} RR</span>}
        </span>
      </td>
      <td>
        <span className="agent-cell">
          <RankBadge tier={peakTier} size="small" />
          <RankName tier={peakTier} />
        </span>
      </td>
      <td>{currentAct ? `${currentAct.games} · ${formatPercent(currentAct.wins / currentAct.games)}` : "·"}</td>
      <td>
        {form.map((game) => (
          <span key={game.matchId} className={game.rankedRatingEarned > 0 ? "result-mark win" : "result-mark"} />
        ))}
      </td>
    </>
  );
}

interface LiveTeamProps {
  players: LivePlayer[];
  names: Map<string, PlayerName>;
  agentsById: Map<string, Agent>;
  title: string;
}

function LiveTeam({ players, names, agentsById, title }: LiveTeamProps) {
  const client = useRiotClient();
  const navigator = useNavigator();
  return (
    <table className="match-table scoreboard live-team">
      <thead>
        <tr>
          <th>{title}</th>
          <th>Rank</th>
          <th>Peak act rank</th>
          <th>This act</th>
          <th>Last {FORM_GAMES}</th>
        </tr>
      </thead>
      <tbody>
        {players.map((player) => {
          const agent = player.agentId ? agentsById.get(player.agentId) : undefined;
          const name = names.get(player.puuid);
          return (
            <tr
              key={player.puuid}
              className="clickable"
              onClick={() => navigator.open({ kind: "player", puuid: player.puuid })}
            >
              <td>
                <span className={player.isAgentLocked ? "agent-cell" : "agent-cell is-picking"}>
                  {agent && <img src={agent.displayIconSmall} alt={agent.displayName} title={agent.displayName} />}
                  <span className="player-name">
                    {name ? name.gameName : player.isNameHidden ? "Hidden name" : (agent?.displayName ?? "Picking…")}
                    {name && <span className="tag">#{name.tagLine}</span>}
                  </span>
                  {player.puuid === client.puuid && <span className="you-tag">you</span>}
                </span>
              </td>
              <PlayerSnapshot puuid={player.puuid} />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function useLiveMatch() {
  const client = useRiotClient();
  const live = useAsync(async () => {
    const match = await client.getLiveMatch();
    if (!match) return null;
    const visible = match.players.filter((player) => !player.isNameHidden || player.puuid === client.puuid);
    const [names, agentsById, mapsByUrl] = await Promise.all([
      client.getNames(visible.map((player) => player.puuid)),
      fetchAgentsById(),
      fetchMapsByUrl(),
    ]);
    return { match, names, agentsById, mapName: mapsByUrl.get(match.mapId)?.displayName ?? "Unknown map" };
  }, [client]);

  useEffect(() => {
    const timer = window.setInterval(live.reload, LIVE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [live.reload]);

  return live;
}

type LiveMatchState = ReturnType<typeof useLiveMatch>;
type LiveMatchData = NonNullable<LiveMatchState["data"]>;

interface ScoreTrack {
  firstKnownRound: number;
  results: RoundResult[];
  last: RoundScore;
}

const scoreTracks = new Map<string, ScoreTrack>();

function trackScore(matchId: string, score: RoundScore): ScoreTrack {
  const previous = scoreTracks.get(matchId);
  const wins = previous ? score.ally - previous.last.ally : 0;
  const losses = previous ? score.enemy - previous.last.enemy : 0;
  const track: ScoreTrack =
    !previous || wins < 0 || losses < 0
      ? { firstKnownRound: score.ally + score.enemy, results: [], last: score }
      : {
          ...previous,
          results: [...previous.results, ...Array<RoundResult>(wins).fill("won"), ...Array<RoundResult>(losses).fill("lost")],
          last: score,
        };
  scoreTracks.set(matchId, track);
  return track;
}

function describeCall(read: EconomyRead): string {
  const theirs = `They likely have about ${formatNumber(read.enemyCredits)}`;
  switch (read.call) {
    case "pistol":
      return "Pistol round.";
    case "overtime":
      return "Overtime: everyone gets 5000, full buy.";
    case "full":
      return `Full buy, you should have about ${formatNumber(read.allyCredits)}. ${theirs}.`;
    case "eco":
      return `Save this round and full buy the next. ${theirs}, a ${read.enemyBuy} buy, and forcing into it loses more than it wins.`;
    case "force":
      return `Force buy. ${theirs}, so they're on a ${read.enemyBuy} buy and a force has a real shot.`;
  }
}

function NextRoundCard({ data }: { data: LiveMatchData }) {
  const client = useRiotClient();
  const score = useAsync(() => client.getRoundScore(), [client, data]);
  const coach = useAsync(() => client.getCoachReport(), [client]);
  const teamId = data.match.players.find((player) => player.puuid === client.puuid)?.teamId;
  if (data.match.phase !== "ingame" || !teamId || (score.isLoading && !score.data)) return null;
  if (!score.data)
    return <p className="muted">Round score shows up when valdesk runs on the PC you play on, next to the Riot Client.</p>;
  const track = trackScore(data.match.matchId, score.data);
  const read = readEconomy(track.results, track.firstKnownRound, teamId, coach.data?.buys ?? []);
  return (
    <div className={read.call === "eco" ? "advice is-warning" : "advice"}>
      <p className="muted">
        {score.data.ally} : {score.data.enemy} · round {read.nextRound + 1} on {read.side}
        {read.isRough ? " · rough money estimate, valdesk joined mid-half" : ""}
      </p>
      <p className="statement">{describeCall(read)}</p>
    </div>
  );
}

function HintsCard({ data }: { data: LiveMatchData }) {
  const client = useRiotClient();
  const { match, names, agentsById, mapName } = data;
  const myAgentId = match.players.find((player) => player.puuid === client.puuid)?.agentId ?? null;
  const rosterKey = match.players.map((player) => player.puuid).join();
  const hints = useAsync(async () => {
    const [myMatches, coach, tiers, snapshots] = await Promise.all([
      client.getMatches(HINT_MATCH_LIMIT),
      client.getCoachReport(),
      fetchCompetitiveTiers(),
      Promise.all(match.players.map((player) => fetchSnapshot(client, player.puuid))),
    ]);
    const players = match.players.map((player, index) => ({
      label:
        names.get(player.puuid)?.gameName ??
        (player.agentId ? agentsById.get(player.agentId)?.displayName : undefined) ??
        "A player",
      isAlly: player.isAlly,
      tier: snapshots[index].latest?.tierAfter ?? 0,
      peakTier: snapshots[index].peakTier,
      recentWins: snapshots[index].form.filter((game) => game.rankedRatingEarned > 0).length,
    }));
    return buildHints({
      mapId: match.mapId,
      mapName,
      myAgentId,
      myMatches,
      coach,
      players: match.phase === "ingame" ? players : players.filter((player) => player.isAlly),
      agentName: (agentId) => agentsById.get(agentId)?.displayName ?? "That agent",
      rankName: (tier) => formatTitleCase(tiers.get(tier)?.tierName ?? "a higher rank"),
    });
  }, [client, match.mapId, match.phase, myAgentId, rosterKey]);

  if (!hints.data || hints.data.length === 0) return null;
  return (
    <div className="stack">
      {hints.data.map((hint) => (
        <div key={hint.text} className={hint.tone === "warn" ? "advice is-warning" : "advice"}>
          <p className="statement">{hint.text}</p>
        </div>
      ))}
    </div>
  );
}

function LiveMatchCard({ live }: { live: LiveMatchState }) {
  return (
    <Card title="Current match">
      <AsyncContent state={live}>
        {(data) =>
          data ? (
            <div className="stack">
              <p className="muted">
                {data.match.phase === "pregame" ? "Agent select" : "In game"} · {data.mapName}
              </p>
              <NextRoundCard data={data} />
              <HintsCard data={data} />
              <LiveTeam
                title="Your team"
                players={data.match.players.filter((player) => player.isAlly)}
                names={data.names}
                agentsById={data.agentsById}
              />
              {data.match.phase === "ingame" && (
                <LiveTeam
                  title="Opponents"
                  players={data.match.players.filter((player) => !player.isAlly)}
                  names={data.names}
                  agentsById={data.agentsById}
                />
              )}
            </div>
          ) : (
            <p className="muted">Not in a match. Your lobby shows up here from agent select on.</p>
          )
        }
      </AsyncContent>
    </Card>
  );
}

function MemberRow({ member }: { member: PartyMember }) {
  return (
    <div className="row member-row">
      <PlayerCardArt cardId={member.playerCardId} variant="smallArt" />
      <div className="member-name">
        <span>
          {member.gameName}
          <span className="tag">#{member.tagLine}</span>
        </span>
        <small className={member.isReady ? "ready" : "not-ready"}>{member.isReady ? "Ready" : "Not ready"}</small>
      </div>
      {member.isOwner && <span className="owner-dot" title="Party leader" />}
      {member.competitiveTier > 0 && <RankBadge tier={member.competitiveTier} size="small" />}
    </div>
  );
}

function QueueButton({ party, onToggled }: { party: Party; onToggled: () => void }) {
  const client = useRiotClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const toggleQueue = async () => {
    try {
      await client.setQueueing(party.id, !party.isQueueing);
      setActionError(null);
      onToggled();
    } catch (reason) {
      setActionError(String(reason));
    }
  };

  return (
    <>
      <div className="party-footer">
        <span className="pill"><QueueName queueId={party.queueId} /></span>
        <button className={party.isQueueing ? "button primary queueing" : "button primary"} onClick={toggleQueue}>
          <Icon name={party.isQueueing ? "stop" : "play"} />
          {party.isQueueing ? "Stop queue" : "Start"}
        </button>
      </div>
      {actionError && <p className="error-text">{actionError}</p>}
    </>
  );
}

function PartyCard({ matchPhase }: { matchPhase: string | null }) {
  const client = useRiotClient();
  const party = useAsync(() => client.getParty(), [client, matchPhase]);
  return (
    <Card title="Party" action={<IconButton icon="refresh" label="Refresh party" onClick={party.reload} />}>
      <AsyncContent state={party}>
        {(data) => (
          <>
            <div className="row-stack">
              {data.members.map((member) => (
                <MemberRow key={member.puuid} member={member} />
              ))}
            </div>
            {matchPhase === null && <QueueButton party={data} onToggled={party.reload} />}
          </>
        )}
      </AsyncContent>
    </Card>
  );
}

function LoadoutCard() {
  const client = useRiotClient();
  const identity = useAsync(() => client.getIdentity(), [client]);
  const title = useAsync(
    async () => (identity.data ? fetchPlayerTitle(identity.data.playerTitleId) : null),
    [identity.data?.playerTitleId],
  );
  return (
    <Card title="Loadout">
      <AsyncContent state={identity} skeletonRows={2}>
        {(data) => (
          <>
            <div className="banner">
              <PlayerCardArt cardId={data.playerCardId} variant="wideArt" />
            </div>
            <div className="row-stack">
              <div className="row">
                <span>Title</span>
                <span className="muted">{title.data?.titleText ?? "None"}</span>
              </div>
              <div className="row">
                <span>Account level</span>
                <span className="muted">{data.accountLevel}</span>
              </div>
            </div>
          </>
        )}
      </AsyncContent>
    </Card>
  );
}

function MissionsCard() {
  const client = useRiotClient();
  const missions = useAsync(async () => {
    const [progress, missionsById] = await Promise.all([client.getMissions(), fetchMissionsById()]);
    return progress
      .map((entry) => ({ ...entry, mission: missionsById.get(entry.missionId) }))
      .filter((entry) => entry.mission?.type === WEEKLY_MISSION_TYPE);
  }, [client]);

  return (
    <Card
      title="Weekly missions"
      action={<IconButton icon="refresh" label="Refresh missions" onClick={missions.reload} />}
    >
      <AsyncContent state={missions}>
        {(entries) => (
          <div className="row-stack">
            {entries.length === 0 && <p className="muted">No weekly missions right now</p>}
            {entries.map(({ missionId, progress, isComplete, mission }) => (
              <div key={missionId} className={`mission ${isComplete ? "complete" : ""}`}>
                <div className="mission-head">
                  <span>{mission?.title}</span>
                  <span className="muted">+{formatNumber(mission?.xpGrant ?? 0)} XP</span>
                </div>
                <ProgressBar value={progress} max={mission?.progressToComplete ?? 0} />
                <small className="muted">
                  {formatNumber(progress)} / {formatNumber(mission?.progressToComplete ?? 0)}
                </small>
              </div>
            ))}
          </div>
        )}
      </AsyncContent>
    </Card>
  );
}

export function LiveView() {
  const live = useLiveMatch();
  const matchPhase = live.data?.match.phase ?? null;
  return (
    <div className="stack">
      <LiveMatchCard live={live} />
      <div className="columns">
        <div className="column">
          <PartyCard matchPhase={matchPhase} />
          <LoadoutCard />
        </div>
        <div className="column">
          <MissionsCard />
        </div>
      </div>
    </div>
  );
}
