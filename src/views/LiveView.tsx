import { useEffect, useState } from "react";

import {
  AsyncContent,
  Card,
  CountUp,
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
const LIST_STAGGER_MS = 40;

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

  if (snapshot.error) return <span className="error-text">{snapshot.error}</span>;
  if (!snapshot.data) return <span className="skeleton skeleton-inline" />;
  const { latest, form, currentAct, peakTier } = snapshot.data;
  const tier = latest?.tierAfter ?? 0;
  return (
    <div className="live-rank">
      {peakTier > tier && (
        <span className="peak-badge" data-tip="Peak act rank">
          <RankBadge tier={peakTier} size="small" />
        </span>
      )}
      <RankBadge tier={tier} size="small" />
      <div>
        <strong>
          <RankName tier={tier} />
          {latest && <span className="muted"> {latest.rankedRatingAfter}</span>}
        </strong>
        <small className="muted">
          {currentAct ? `${currentAct.games} games · ${formatPercent(currentAct.wins / currentAct.games)}` : "No games this act"}
        </small>
      </div>
      <span className="form-dots" data-tip={`Last ${FORM_GAMES} ranked games`}>
        {form.map((game) => (
          <i key={game.matchId} className={game.rankedRatingEarned > 0 ? "win" : "loss"} />
        ))}
      </span>
    </div>
  );
}

interface LiveTeamProps {
  players: LivePlayer[];
  names: Map<string, PlayerName>;
  agentsById: Map<string, Agent>;
  title: string;
  side: "ally" | "enemy";
}

function LiveTeam({ players, names, agentsById, title, side }: LiveTeamProps) {
  const client = useRiotClient();
  const navigator = useNavigator();
  return (
    <section className={`live-team live-team-${side}`}>
      <h2 className="label">{title}</h2>
      {players.map((player, index) => {
        const agent = player.agentId ? agentsById.get(player.agentId) : undefined;
        const name = names.get(player.puuid);
        const isYou = player.puuid === client.puuid;
        return (
          <button
            key={player.puuid}
            className={`live-player${isYou ? " is-you" : ""}${player.isAgentLocked ? "" : " is-picking"}`}
            style={{ animationDelay: `${index * LIST_STAGGER_MS}ms` }}
            onClick={() => navigator.open({ kind: "player", puuid: player.puuid })}
          >
            <span className="live-agent">
              {agent && <img src={agent.displayIconSmall} alt={agent.displayName} data-tip={agent.displayName} />}
            </span>
            <span className="live-player-name">
              <span className="player-name">
                {name ? name.gameName : player.isNameHidden ? "Hidden name" : (agent?.displayName ?? "Picking…")}
                {name && <span className="tag">#{name.tagLine}</span>}
              </span>
              <small className="muted">
                {isYou ? <span className="you-tag">You</span> : null}
                {agent?.displayName ?? "Picking"}
              </small>
            </span>
            <PlayerSnapshot puuid={player.puuid} />
          </button>
        );
      })}
    </section>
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
    const map = mapsByUrl.get(match.mapId);
    return { match, names, agentsById, mapName: map?.displayName ?? "Unknown map", mapSplash: map?.splash ?? null };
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

const CALL_HEADLINES: Record<EconomyRead["call"], string> = {
  pistol: "Pistol",
  overtime: "Overtime",
  full: "Full buy",
  eco: "Save",
  force: "Force",
};

function describeCall(read: EconomyRead): string {
  const theirs = `they have about ${formatNumber(read.enemyCredits)}`;
  switch (read.call) {
    case "pistol":
      return "First round of the half, everyone starts at 800.";
    case "overtime":
      return "Everyone gets 5,000 this round.";
    case "full":
      return `You should have about ${formatNumber(read.allyCredits)}, ${theirs}.`;
    case "eco":
      return `They're on a ${read.enemyBuy} buy, ${theirs}. Forcing into it loses more than it wins, full buy next round.`;
    case "force":
      return `They're on a ${read.enemyBuy} buy, ${theirs}. A force has a real shot.`;
  }
}

interface RoundCall {
  score: RoundScore;
  read: EconomyRead;
}

function useRoundCall(data: LiveMatchData): { call: RoundCall | null; isMissing: boolean } {
  const client = useRiotClient();
  const score = useAsync(() => client.getRoundScore(), [client, data]);
  const coach = useAsync(() => client.getCoachReport(), [client]);
  const teamId = data.match.players.find((player) => player.puuid === client.puuid)?.teamId;
  if (data.match.phase !== "ingame" || !teamId) return { call: null, isMissing: false };
  if (!score.data) return { call: null, isMissing: !score.isLoading };
  const track = trackScore(data.match.matchId, score.data);
  return {
    call: { score: score.data, read: readEconomy(track.results, track.firstKnownRound, teamId, coach.data?.buys ?? []) },
    isMissing: false,
  };
}

function LiveHero({ data }: { data: LiveMatchData }) {
  const client = useRiotClient();
  const { call, isMissing } = useRoundCall(data);
  const myAgentId = data.match.players.find((player) => player.puuid === client.puuid)?.agentId;
  const myAgent = myAgentId ? data.agentsById.get(myAgentId) : undefined;
  const phase = data.match.phase === "pregame" ? "Agent select" : "In game";
  return (
    <section className={`hero${call ? ` call-${call.read.call}` : ""}`}>
      {data.mapSplash && <img className="hero-map" src={data.mapSplash} alt="" />}
      {myAgent?.fullPortrait && <img className="hero-agent" key={myAgent.uuid} src={myAgent.fullPortrait} alt="" />}
      <div className="hero-content">
        <div className="hero-meta">
          <span className="live-dot" />
          <span>{phase}</span>
          <span className="muted">·</span>
          <span>{data.mapName}</span>
          {call && (
            <span className="chip">
              Round {call.read.nextRound + 1} · {call.read.side}
            </span>
          )}
        </div>
        {call ? (
          <div className="live-call" key={`${call.score.ally}:${call.score.enemy}`}>
            <div className="live-score">
              <b className="gain"><CountUp text={String(call.score.ally)} /></b>
              <i>:</i>
              <b className="drop"><CountUp text={String(call.score.enemy)} /></b>
            </div>
            <div className="live-call-text">
              <span className="label">Next round</span>
              <strong>{CALL_HEADLINES[call.read.call]}</strong>
              <p>{describeCall(call.read)}</p>
              {call.read.isRough && <small className="muted">Rough money estimate, valdesk joined mid-half.</small>}
            </div>
          </div>
        ) : (
          <p className="hero-note">
            {isMissing
              ? "Round score shows up when valdesk runs on the PC you play on, next to the Riot Client."
              : data.match.phase === "pregame"
                ? "Lock in. Your team is below, opponents show up once the match loads."
                : "Waiting for the round score."}
          </p>
        )}
      </div>
    </section>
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
    <ul className="hint-list">
      {hints.data.map((hint, index) => (
        <li key={hint.text} className={`hint hint-${hint.tone}`} style={{ animationDelay: `${index * LIST_STAGGER_MS}ms` }}>
          {hint.text}
        </li>
      ))}
    </ul>
  );
}

function LiveMatchSection({ live }: { live: LiveMatchState }) {
  if (live.error) return <p className="error-text">{live.error}</p>;
  if (!live.hasResult) return <div className="hero hero-loading skeleton" />;
  const data = live.data;
  if (!data)
    return (
      <section className="hero is-idle">
        <div className="hero-content">
          <div className="hero-meta">
            <span className="live-dot" />
            <span>Not in a match</span>
          </div>
          <p className="hero-note">Your lobby shows up here from agent select on.</p>
        </div>
      </section>
    );
  const allies = data.match.players.filter((player) => player.isAlly);
  const enemies = data.match.players.filter((player) => !player.isAlly);
  return (
    <>
      <LiveHero data={data} />
      <HintsCard data={data} />
      <div className={data.match.phase === "ingame" ? "live-teams" : "live-teams is-single"}>
        <LiveTeam title="Your team" side="ally" players={allies} names={data.names} agentsById={data.agentsById} />
        {data.match.phase === "ingame" && (
          <LiveTeam title="Opponents" side="enemy" players={enemies} names={data.names} agentsById={data.agentsById} />
        )}
      </div>
    </>
  );
}

function MemberRow({ member }: { member: PartyMember }) {
  return (
    <div className="row member-row">
      <PlayerCardArt cardId={member.playerCardId} variant="smallArt" />
      <div className="member-name">
        <span>
          {member.gameName}
          {member.tagLine && <span className="tag">#{member.tagLine}</span>}
        </span>
        <small className={member.isReady ? "ready" : "not-ready"}>{member.isReady ? "Ready" : "Not ready"}</small>
      </div>
      {member.isOwner && <span className="owner-dot" data-tip="Party leader" />}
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
      <LiveMatchSection live={live} />
      <div className="live-grid">
        <PartyCard matchPhase={matchPhase} />
        <MissionsCard />
        <LoadoutCard />
      </div>
    </div>
  );
}
