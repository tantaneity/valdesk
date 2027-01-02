import { ALL_SAVED_MATCHES, COMPETITIVE_QUEUE } from "../constants";
import { ShareButton } from "../components/ShareButton";
import { AsyncContent, Card, Figures } from "../components/ui";
import { formatDecimal, formatMatchDate, formatRelative, formatSigned } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { fetchAgentsById, fetchCompetitiveTiers, fetchMapsByUrl } from "../riot/content";
import { inMode } from "../riot/modes";
import type { MatchRow, RankPoint, RiotClient } from "../riot/types";
import type { CardResult, ShareCard } from "../shareCard";
import { NOT_APPLICABLE } from "./MatchesView";

const SESSION_GAP_MS = 100 * 60 * 1000;
const RR_PER_TIER = 100;
const CHART_WIDTH = 720;
const CHART_HEIGHT = 200;
const CHART_PADDING = 12;
const AXIS_GUTTER = 120;
const AXIS_LABEL_OFFSET = 4;
const MIN_POINTS = 2;
const RESULT_LETTERS: Record<CardResult, string> = { win: "W", loss: "L", draw: "D" };

function latestSession(matches: MatchRow[]): MatchRow[] {
  const ordered = [...matches].sort((left, right) => right.startedAt - left.startedAt);
  const session: MatchRow[] = [];
  for (const match of ordered) {
    const newer = session[session.length - 1];
    if (newer && newer.startedAt - match.startedAt > SESSION_GAP_MS) break;
    session.push(match);
  }
  return session;
}

const total = (matches: MatchRow[], pick: (match: MatchRow) => number) =>
  matches.reduce((sum, match) => sum + pick(match), 0);

function gameResult(match: MatchRow): CardResult {
  if (match.roundsWon === match.roundsLost) return "draw";
  return match.won ? "win" : "loss";
}

function sessionRecord(session: MatchRow[]) {
  const results = session.map(gameResult);
  const count = (wanted: CardResult) => results.filter((result) => result === wanted).length;
  const [wins, losses, draws] = [count("win"), count("loss"), count("draw")];
  return { wins, losses, draws, text: draws > 0 ? `${wins}–${losses}–${draws}` : `${wins}–${losses}` };
}

function sessionResult(wins: number, losses: number): CardResult {
  if (wins === losses) return "draw";
  return wins > losses ? "win" : "loss";
}

function mostPlayedAgent(session: MatchRow[]): string {
  const games = new Map<string, number>();
  for (const match of session) games.set(match.agentId, (games.get(match.agentId) ?? 0) + 1);
  return [...games].sort((left, right) => right[1] - left[1])[0][0];
}

interface SessionCardSource {
  session: MatchRow[];
  rrEarned: number | null;
  figures: ShareCard["figures"];
}

async function buildSessionCard(client: RiotClient, { session, rrEarned, figures }: SessionCardSource): Promise<ShareCard> {
  const [names, mapsByUrl, agentsById] = await Promise.all([
    client.getNames([client.puuid]),
    fetchMapsByUrl(),
    fetchAgentsById(),
  ]);
  const { wins, losses, text } = sessionRecord(session);
  return {
    context: `Ranked session of ${session.length} ${session.length === 1 ? "game" : "games"} · ${formatMatchDate(session[session.length - 1].startedAt)}`,
    player: names.get(client.puuid)?.gameName ?? "",
    headline: text,
    result: sessionResult(wins, losses),
    rrEarned,
    figures,
    rounds: [],
    games: session.map((match) => ({
      map: mapsByUrl.get(match.mapId)?.displayName ?? "Unknown map",
      score: `${match.roundsWon}–${match.roundsLost}`,
      killLine: `${match.kills} / ${match.deaths} / ${match.assists}`,
      rrEarned: match.rrEarned,
      result: gameResult(match),
    })),
    portrait: agentsById.get(mostPlayedAgent(session))?.fullPortrait ?? null,
  };
}

export function SessionCard() {
  const client = useRiotClient();
  const navigator = useNavigator();
  const { dataVersion } = useSync();
  const matches = useAsync(() => client.getMatches(ALL_SAVED_MATCHES), [client, dataVersion]);

  return (
    <Card title="Last ranked session">
      <AsyncContent state={matches}>
        {(rows) => {
          const session = latestSession(inMode(rows, COMPETITIVE_QUEUE));
          if (session.length === 0) return <p className="empty-note">No saved ranked games yet.</p>;
          const record = sessionRecord(session);
          const knownRr = session.filter((match) => match.rrEarned !== null);
          const rounds = total(session, (match) => match.roundsPlayed);
          const rrEarned = knownRr.length > 0 ? total(knownRr, (match) => match.rrEarned ?? 0) : null;
          const kills = total(session, (match) => match.kills);
          const deaths = total(session, (match) => match.deaths);
          const killDeath = formatDecimal(kills / Math.max(deaths, 1), 2);
          const averageScore = rounds > 0 ? formatDecimal(total(session, (match) => match.score) / rounds, 0) : NOT_APPLICABLE;
          const sharedFigures = [
            { label: "K / D", value: killDeath },
            { label: "ACS", value: averageScore },
            { label: "kills", value: String(kills) },
            { label: "deaths", value: String(deaths) },
          ];
          const figures = [
            { label: "games", value: String(session.length) },
            { label: record.draws > 0 ? "w–l–d" : "won–lost", value: record.text },
            {
              label: knownRr.length < session.length ? `RR, ${knownRr.length} of ${session.length} games` : "RR",
              value: rrEarned === null ? NOT_APPLICABLE : formatSigned(rrEarned),
            },
            { label: "acs", value: averageScore },
            { label: "k / d", value: killDeath },
          ];
          return (
            <>
              <div className="session-head">
                <p className="muted">Last game {formatRelative(session[0].startedAt)}</p>
                <ShareButton buildCard={() => buildSessionCard(client, { session, rrEarned, figures: sharedFigures })} />
              </div>
              <Figures figures={figures} isCompact />
              <div className="session-games">
                {[...session].reverse().map((match) => (
                  <button
                    key={match.matchId}
                    className={`session-game ${gameResult(match)}`}
                    data-tip={`${match.roundsWon}–${match.roundsLost}`}
                    onClick={() => navigator.open({ kind: "match", matchId: match.matchId, focusPuuid: client.puuid })}
                  >
                    {match.rrEarned !== null ? formatSigned(match.rrEarned) : RESULT_LETTERS[gameResult(match)]}
                  </button>
                ))}
              </div>
            </>
          );
        }}
      </AsyncContent>
    </Card>
  );
}

const ladderValue = (point: RankPoint) => point.tier * RR_PER_TIER + point.rr;

export function RankProgressCard({ progress }: { progress: RankPoint[] }) {
  const tiers = useAsync(fetchCompetitiveTiers, []);
  if (progress.length < MIN_POINTS) return null;
  const values = progress.map(ladderValue);
  const low = Math.floor(Math.min(...values) / RR_PER_TIER) * RR_PER_TIER;
  const high = Math.ceil((Math.max(...values) + 1) / RR_PER_TIER) * RR_PER_TIER;
  const x = (index: number) =>
    AXIS_GUTTER + (index / (progress.length - 1)) * (CHART_WIDTH - AXIS_GUTTER - CHART_PADDING);
  const y = (value: number) =>
    CHART_HEIGHT - CHART_PADDING - ((value - low) / (high - low)) * (CHART_HEIGHT - CHART_PADDING * 2);
  const boundaries = Array.from({ length: (high - low) / RR_PER_TIER + 1 }, (_, index) => low + index * RR_PER_TIER);
  const net = progress.reduce((sum, point) => sum + point.rrEarned, 0);

  return (
    <Card title={`Rank progress · ${progress.length} rated games`}>
      <figure className="trend">
        <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img" aria-label="Rank and RR after each rated game">
          {boundaries.map((value) => (
            <g key={value}>
              <line className="trend-mean" x1={AXIS_GUTTER} x2={CHART_WIDTH - CHART_PADDING} y1={y(value)} y2={y(value)} />
              {value < high && (
                <text className="trend-axis" x={0} y={y(value + RR_PER_TIER / 2) + AXIS_LABEL_OFFSET}>
                  {tiers.data?.get(value / RR_PER_TIER)?.tierName ?? ""}
                </text>
              )}
            </g>
          ))}
          <polyline className="trend-line" points={values.map((value, index) => `${x(index)},${y(value)}`).join(" ")} />
          {progress.map((point, index) => (
            <circle
              key={point.startedAt}
              className={point.rrEarned >= 0 ? "trend-dot win" : "trend-dot"}
              cx={x(index)}
              cy={y(values[index])}
              r={4}
              data-tip={`${formatSigned(point.rrEarned)} RR · ${point.rr} RR after · ${formatRelative(point.startedAt)}`}
            />
          ))}
        </svg>
        <figcaption className="muted">
          RR after each rated game, oldest on the left. {formatSigned(net)} RR over this stretch.
        </figcaption>
      </figure>
    </Card>
  );
}
