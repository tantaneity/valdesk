import { RankBadge } from "../components/ui";
import { formatPercent, formatTitleCase } from "../format";
import { useAsync, useNavigator, useRiotClient } from "../hooks";
import { fetchCompetitiveTiers, fetchSeasonsById } from "../riot/content";
import type { Agent } from "../riot/content";
import { buildHints } from "../riot/hints";
import type { LivePlayer, PlayerName, RiotClient, RoundScore } from "../riot/types";
import type { LiveMatchData } from "./LiveView";

const FORM_GAMES = 5;
const HINT_MATCH_LIMIT = 500;
const MISSING_SCORE_NOTE = "Round score shows up when valdesk runs on the PC you play on, next to the Riot Client.";
const AGENT_SELECT_NOTE = "Opponents show up once the match loads.";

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

const ROUNDS_PER_HALF = 12;
const REGULATION_ROUNDS = 2 * ROUNDS_PER_HALF;
const ATTACKING_FIRST_TEAM = "red";

function sideFor(teamId: string, round: number): "Attack" | "Defense" {
  const startsOnAttack = teamId.toLowerCase() === ATTACKING_FIRST_TEAM;
  const isFirstSideOrder = round < ROUNDS_PER_HALF || (round >= REGULATION_ROUNDS && (round - REGULATION_ROUNDS) % 2 === 0);
  return startsOnAttack === isFirstSideOrder ? "Attack" : "Defense";
}

function useRoundScore(data: LiveMatchData): { score: RoundScore | null; teamId: string | undefined; isMissing: boolean } {
  const client = useRiotClient();
  const score = useAsync(() => client.getRoundScore(), [client, data]);
  const teamId = data.match.players.find((player) => player.puuid === client.puuid)?.teamId;
  if (data.match.phase !== "ingame" || !teamId) return { score: null, teamId, isMissing: false };
  return { score: score.data ?? null, teamId, isMissing: !score.data && !score.isLoading };
}

function useHints(data: LiveMatchData) {
  const client = useRiotClient();
  const { match, names, agentsById, mapName } = data;
  const myAgentId = match.players.find((player) => player.puuid === client.puuid)?.agentId ?? null;
  const rosterKey = match.players.map((player) => player.puuid).join();
  return useAsync(async () => {
    const [myMatches, tiers, snapshots] = await Promise.all([
      client.getMatches(HINT_MATCH_LIMIT),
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
      players: match.phase === "ingame" ? players : players.filter((player) => player.isAlly),
      agentName: (agentId) => agentsById.get(agentId)?.displayName ?? "That agent",
      rankName: (tier) => formatTitleCase(tiers.get(tier)?.tierName ?? "a higher rank"),
    });
  }, [client, match.mapId, match.phase, myAgentId, rosterKey]);
}


interface LobbyPlayer {
  player: LivePlayer;
  agent: Agent | undefined;
  name: PlayerName | undefined;
  snapshot: Snapshot | null | undefined;
  isYou: boolean;
}

function useLobby(data: LiveMatchData): LobbyPlayer[] {
  const client = useRiotClient();
  const roster = data.match.players.map((player) => player.puuid).join();
  const snapshots = useAsync(async () => {
    const puuids = roster.split(",");
    const results = await Promise.allSettled(puuids.map((puuid) => fetchSnapshot(client, puuid)));
    return new Map(results.map((result, index) => [puuids[index], result.status === "fulfilled" ? result.value : null]));
  }, [client, roster]);
  return data.match.players.map((player) => ({
    player,
    agent: player.agentId ? data.agentsById.get(player.agentId) : undefined,
    name: data.names.get(player.puuid),
    snapshot: snapshots.data?.get(player.puuid),
    isYou: player.puuid === client.puuid,
  }));
}

function byRank(left: LobbyPlayer, right: LobbyPlayer): number {
  const leftLatest = left.snapshot?.latest;
  const rightLatest = right.snapshot?.latest;
  return (
    (rightLatest?.tierAfter ?? 0) - (leftLatest?.tierAfter ?? 0) ||
    (rightLatest?.rankedRatingAfter ?? 0) - (leftLatest?.rankedRatingAfter ?? 0)
  );
}

function displayNameOf({ name, agent }: LobbyPlayer): string {
  return name?.gameName ?? agent?.displayName ?? "Picking";
}

function StripStats({ snapshot }: { snapshot: LobbyPlayer["snapshot"] }) {
  const tiers = useAsync(fetchCompetitiveTiers, []);
  if (snapshot === undefined) return <span className="skeleton skeleton-inline" />;
  if (snapshot === null) return <span className="strip-won">No stats</span>;
  const { latest, form, currentAct, peakTier } = snapshot;
  const tier = latest?.tierAfter ?? 0;
  const rankName = (rank: number) => formatTitleCase(tiers.data?.get(rank)?.tierName ?? "Unrated");
  const results = [...form].reverse().map((game) => (game.rankedRatingEarned > 0 ? "W" : "L"));
  const details = [
    rankName(tier),
    ...(peakTier > tier ? [`peak ${rankName(peakTier)}`] : []),
    ...(currentAct ? [`${currentAct.games} games this act`] : []),
    ...(results.length > 0 ? [`last ${results.length}: ${results.join(" ")}`] : []),
  ];
  return (
    <span className="strip-stats" data-tip={details.join(", ")}>
      <span className="strip-rank">
        <RankBadge tier={tier} size="small" />
        {latest?.rankedRatingAfter}
      </span>
      <span className="strip-won">
        {currentAct ? `${formatPercent(currentAct.wins / currentAct.games)} won` : "No games"}
      </span>
    </span>
  );
}

function PlayerStrip({ entry }: { entry: LobbyPlayer }) {
  const navigator = useNavigator();
  const { player, agent, name, snapshot, isYou } = entry;
  const classes = ["strip", isYou && "is-you", !player.isAgentLocked && "is-picking"].filter(Boolean).join(" ");
  return (
    <button className={classes} onClick={() => navigator.open({ kind: "player", puuid: player.puuid })}>
      <span className="strip-art" data-tip={agent?.displayName}>
        {agent?.fullPortrait && <img src={agent.fullPortrait} alt={agent.displayName} />}
      </span>
      <span className={name ? "strip-name" : "strip-name is-hidden"} data-tip={name ? `${name.gameName}#${name.tagLine}` : "Name hidden"}>
        {displayNameOf(entry)}
      </span>
      <StripStats snapshot={snapshot} />
    </button>
  );
}

function LineupTeam({ players, side }: { players: LobbyPlayer[]; side: "ally" | "enemy" }) {
  return (
    <div className={`lineup-team lineup-${side}`}>
      {[...players].sort(byRank).map((entry) => (
        <PlayerStrip key={entry.player.puuid} entry={entry} />
      ))}
    </div>
  );
}

function describeSituation(data: LiveMatchData, score: RoundScore | null, teamId: string | undefined): string {
  if (data.match.phase === "pregame") return "Agent select";
  if (!score || !teamId) return "In game";
  const round = score.ally + score.enemy;
  return `Round ${round + 1}, ${sideFor(teamId, round) === "Attack" ? "attacking" : "defending"}`;
}

export function LiveLineup({ data }: { data: LiveMatchData }) {
  const lobby = useLobby(data);
  const hints = useHints(data);
  const { score, teamId, isMissing } = useRoundScore(data);
  const isPregame = data.match.phase === "pregame";
  const notes = [
    ...(isPregame ? [AGENT_SELECT_NOTE] : []),
    ...(isMissing ? [MISSING_SCORE_NOTE] : []),
    ...(hints.data ?? []).map((hint) => hint.text),
  ];
  return (
    <section className={isPregame ? "lineup is-pregame" : "lineup"}>
      <LineupTeam players={lobby.filter((entry) => entry.player.isAlly)} side="ally" />
      <div className="lineup-middle">
        <h2>{data.mapName}</h2>
        {score && (
          <strong>
            {score.ally}
            <i>{score.enemy}</i>
          </strong>
        )}
        <p>{describeSituation(data, score, teamId)}</p>
      </div>
      {!isPregame && <LineupTeam players={lobby.filter((entry) => !entry.player.isAlly)} side="enemy" />}
      <div className="lineup-notes">
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
    </section>
  );
}
