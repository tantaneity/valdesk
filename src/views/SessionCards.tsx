import { AsyncContent, Card } from "../components/ui";
import { formatDecimal, formatRelative, formatSigned } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { fetchCompetitiveTiers } from "../riot/content";
import type { MatchRow, RankPoint } from "../riot/types";
import { NOT_APPLICABLE } from "./MatchesView";

const SESSION_GAP_MS = 100 * 60 * 1000;
const SESSION_LOOKBACK = 40;
const RR_PER_TIER = 100;
const CHART_WIDTH = 720;
const CHART_HEIGHT = 200;
const CHART_PADDING = 12;
const AXIS_GUTTER = 120;
const AXIS_LABEL_OFFSET = 4;
const MIN_POINTS = 2;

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

export function SessionCard() {
  const client = useRiotClient();
  const navigator = useNavigator();
  const { dataVersion } = useSync();
  const matches = useAsync(() => client.getMatches(SESSION_LOOKBACK), [client, dataVersion]);

  return (
    <Card title="Last session">
      <AsyncContent state={matches}>
        {(rows) => {
          const session = latestSession(rows);
          if (session.length === 0) return <p className="empty-note">No saved matches yet.</p>;
          const wins = session.filter((match) => match.won).length;
          const knownRr = session.filter((match) => match.rrEarned !== null);
          const rounds = total(session, (match) => match.roundsPlayed);
          const figures = [
            { label: "games", value: String(session.length) },
            { label: "won–lost", value: `${wins}–${session.length - wins}` },
            {
              label: knownRr.length < session.length ? `RR, ${knownRr.length} rated` : "RR",
              value: knownRr.length > 0 ? formatSigned(total(knownRr, (match) => match.rrEarned ?? 0)) : NOT_APPLICABLE,
            },
            { label: "acs", value: rounds > 0 ? formatDecimal(total(session, (match) => match.score) / rounds, 0) : NOT_APPLICABLE },
            {
              label: "k / d",
              value: formatDecimal(total(session, (match) => match.kills) / Math.max(total(session, (match) => match.deaths), 1), 2),
            },
          ];
          return (
            <>
              <p className="muted">Last game {formatRelative(session[0].startedAt)}</p>
              <div className="summary-strip compact">
                {figures.map((figure) => (
                  <div key={figure.label}>
                    <strong>{figure.value}</strong>
                    <span className="label">{figure.label}</span>
                  </div>
                ))}
              </div>
              <div className="session-games">
                {[...session].reverse().map((match) => (
                  <button
                    key={match.matchId}
                    className={match.won ? "session-game win" : "session-game"}
                    title={`${match.roundsWon}–${match.roundsLost}`}
                    onClick={() => navigator.open({ kind: "match", matchId: match.matchId, focusPuuid: client.puuid })}
                  >
                    {match.rrEarned !== null ? formatSigned(match.rrEarned) : match.won ? "W" : "L"}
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
            >
              <title>
                {formatSigned(point.rrEarned)} RR · {point.rr} RR after · {formatRelative(point.startedAt)}
              </title>
            </circle>
          ))}
        </svg>
        <figcaption className="muted">
          RR after each rated game, oldest on the left. {formatSigned(net)} RR over this stretch.
        </figcaption>
      </figure>
    </Card>
  );
}
