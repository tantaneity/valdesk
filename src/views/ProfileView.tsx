import { AsyncContent, Card, IconButton, PlayerBanner, PlayerCardArt, RankBadge, RankName } from "../components/ui";
import { RankProgressCard, SessionCard } from "./SessionCards";
import { formatDecimal, formatPercent, formatRelative, formatSigned } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { fetchMapsByUrl, fetchPlayerTitle, fetchSeasonsById } from "../riot/content";
import type { Season } from "../riot/content";
import type {
  Insights,
  MmrEstimate,
  PlayerIdentity,
  RankTarget,
  RankedUpdate,
  SeasonResult,
  TiltReport,
  WinRateBucket,
} from "../riot/types";

const RR_PER_TIER = 100;
const LOW_BUCKET_MARGIN = 0.05;
const ACT_PREFIX = /^ACT/;
const MMR_TONES: Record<MmrEstimate["verdict"], string> = { above: "gain", near: "", below: "drop" };
const MMR_STATEMENTS: Record<MmrEstimate["verdict"], [string, string, string]> = {
  above: ["Your hidden MMR sits ", "above", " your rank. Ranks come quicker from here."],
  near: ["Your hidden MMR is ", "right at", " your rank. Steady climb, no shortcuts."],
  below: ["Your hidden MMR sits ", "below", " your rank. Wins pay less than losses cost."],
};

interface RankHeroProps {
  identity: PlayerIdentity | null;
  latest: RankedUpdate | undefined;
}

function PeakRank({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const { dataVersion } = useSync();
  const peak = useAsync(async () => {
    const [results, seasonsById] = await Promise.all([client.getSeasons(puuid), fetchSeasonsById()]);
    const best = results.reduce<SeasonResult | null>(
      (top, result) => (result.actRankTier > (top?.actRankTier ?? 0) ? result : top),
      null,
    );
    return best && { tier: best.actRankTier, act: seasonName(seasonsById.get(best.seasonId), seasonsById) };
  }, [client, puuid, dataVersion]);
  if (!peak.data) return null;
  return (
    <div className="peak-rank" data-tip="Highest act rank across all acts">
      <span className="label">Peak</span>
      <RankBadge tier={peak.data.tier} size="small" />
      <div>
        <RankName tier={peak.data.tier} />
        <div className="muted">{peak.data.act}</div>
      </div>
    </div>
  );
}

export function RankHero({ identity, latest }: RankHeroProps) {
  const titleId = identity?.playerTitleId;
  const title = useAsync(async () => (titleId ? fetchPlayerTitle(titleId) : null), [titleId]);
  const tier = latest?.tierAfter ?? 0;
  const rankedRating = latest?.rankedRatingAfter ?? 0;
  return (
    <section className="card">
      <div className="identity-hero">
        {identity && (
          <PlayerBanner
            cardId={identity.playerCardId}
            level={identity.accountLevel}
            levelBorderId={identity.levelBorderId}
          />
        )}
        <div className="identity-info">
          {identity?.gameName && (
            <p className="identity-name">
              {identity.gameName}
              {identity.tagLine && <span className="tag">#{identity.tagLine}</span>}
            </p>
          )}
          {title.data?.titleText && <p className="muted">{title.data.titleText}</p>}
          <div className="identity-rank">
            <RankBadge tier={tier} size="large" />
            <div>
              <RankName tier={tier} />
              <div className="rank-meta">{latest ? `${rankedRating} RR` : "No recent ranked games"}</div>
            </div>
          </div>
          <div className="rr-track">
            <span style={{ width: `${Math.min(rankedRating, RR_PER_TIER)}%` }} />
          </div>
          {identity && <PeakRank puuid={identity.puuid} />}
        </div>
      </div>
    </section>
  );
}

function TargetRow({ target }: { target: RankTarget }) {
  const hasEstimate = target.medianGames !== null;
  return (
    <div className="target-row">
      <RankBadge tier={target.tier} size="small" />
      <div>
        <RankName tier={target.tier} />
        <div className="muted">{target.rrNeeded} RR away</div>
      </div>
      <div className="target-games">
        {hasEstimate ? (
          <>
            <strong>{target.medianGames}</strong> games
            <div className="muted">
              80% within {target.lowGames}–{target.highGames}
            </div>
          </>
        ) : (
          <>
            <strong>—</strong>
            <div className="muted">{formatPercent(target.reachProbability)} chance in 150 games</div>
          </>
        )}
      </div>
    </div>
  );
}

function ForecastCard({ mmr }: { mmr: MmrEstimate | null }) {
  if (!mmr) {
    return (
      <Card title="Forecast">
        <p className="empty-note">Need at least 8 rated games to read your MMR.</p>
      </Card>
    );
  }
  const [before, emphasis, after] = MMR_STATEMENTS[mmr.verdict];
  return (
    <Card title={`Forecast · last ${mmr.gamesUsed} games`}>
      <p className="statement">
        {before}
        <em className={MMR_TONES[mmr.verdict]}>{emphasis}</em>
        {after}
      </p>
      <div className="figures">
        <div>
          <strong className="gain">+{formatDecimal(mmr.averageGain)}</strong>
          <span className="label">per win</span>
        </div>
        <div>
          <strong className="drop">−{formatDecimal(mmr.averageLoss)}</strong>
          <span className="label">per loss</span>
        </div>
        <div>
          <strong>{formatPercent(mmr.winRate)}</strong>
          <span className="label">win rate</span>
        </div>
        <div>
          <strong>{formatSigned(Number(formatDecimal(mmr.expectedRrPerGame)))}</strong>
          <span className="label">RR per game</span>
        </div>
      </div>
      <div className="row-stack">
        {mmr.targets.map((target) => (
          <TargetRow key={target.tier} target={target} />
        ))}
      </div>
    </Card>
  );
}

function BarChart({ buckets, baseline, caption }: { buckets: WinRateBucket[]; baseline: number; caption: string }) {
  return (
    <div>
      <div className="label">{caption}</div>
      <div className="bars">
        <div className="baseline" style={{ bottom: `${baseline * 100}%` }} data-tip={`usual ${formatPercent(baseline)}`} />
        {buckets.map((bucket) => (
          <div
            key={bucket.label}
            className={bucket.smoothedWinRate < baseline - LOW_BUCKET_MARGIN ? "bar is-low" : "bar"}
            data-tip={`${bucket.wins} of ${bucket.games} won`}
          >
            <span className="bar-value">{formatPercent(bucket.smoothedWinRate)}</span>
            <div className="bar-fill" style={{ height: `${bucket.smoothedWinRate * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="bar-labels">
        {buckets.map((bucket) => (
          <span key={bucket.label}>
            {bucket.label} <span className="muted">· {bucket.games}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function describeSituation(tilt: TiltReport): string {
  const { lossStreak, sessionGame } = tilt.nextGame;
  const streak = lossStreak === 0 ? "fresh streak" : `${lossStreak} loss${lossStreak > 1 ? "es" : ""} in a row`;
  return sessionGame === 1 ? "New session" : `Game ${sessionGame} of this session, ${streak}`;
}

function TiltCard({ tilt }: { tilt: TiltReport | null }) {
  if (!tilt) {
    return (
      <Card title="Tilt check">
        <p className="empty-note">Tilt check wakes up after 15 ranked games in the database.</p>
      </Card>
    );
  }
  const { nextGame, baseWinRate } = tilt;
  return (
    <Card title="Tilt check">
      <div className={nextGame.shouldTakeBreak ? "advice is-warning" : "advice"}>
        <p className="statement">
          Next game: <em className={nextGame.shouldTakeBreak ? "drop" : "gain"}>{formatPercent(nextGame.winProbability)}</em> to win
        </p>
        <p className="muted">
          {describeSituation(tilt)}. {nextGame.shouldTakeBreak ? "Below" : "Close to"} your usual{" "}
          {formatPercent(baseWinRate)}
          {nextGame.shouldTakeBreak ? ", good moment for a break." : "."}
        </p>
      </div>
      <div className="columns">
        <BarChart buckets={tilt.byLossStreak} baseline={baseWinRate} caption="Win rate after N losses" />
        <BarChart buckets={tilt.bySessionGame} baseline={baseWinRate} caption="Win rate by game in session" />
      </div>
    </Card>
  );
}

function InsightCards({ insights }: { insights: Insights }) {
  return (
    <>
      <RankProgressCard progress={insights.progress} />
      <ForecastCard mmr={insights.mmr} />
      <TiltCard tilt={insights.tilt} />
    </>
  );
}

interface RankedRowProps {
  match: RankedUpdate;
  mapName: string;
  mapImage: string | undefined;
  onOpen: () => void;
}

function RankedRow({ match, mapName, mapImage, onOpen }: RankedRowProps) {
  return (
    <button className="match-row clickable" onClick={onOpen}>
      {mapImage ? <img className="match-map" src={mapImage} alt="" /> : <span />}
      <div className="match-info">
        <strong>{mapName}</strong>
        <small className="muted">{formatRelative(match.startedAt)}</small>
      </div>
      <div className="match-result">
        <strong className={match.rankedRatingEarned >= 0 ? "gain" : "drop"}>{formatSigned(match.rankedRatingEarned)}</strong>
        <small className="muted">{match.rankedRatingAfter} RR</small>
      </div>
      <RankBadge tier={match.tierAfter} size="small" />
    </button>
  );
}

function seasonName(season: Season | undefined, seasonsById: Map<string, Season>): string {
  if (!season) return "Unknown act";
  const episode = season.parentUuid ? seasonsById.get(season.parentUuid) : undefined;
  const act = season.displayName.replace(ACT_PREFIX, "Act");
  return episode ? `${episode.displayName} · ${act}` : act;
}

export function SeasonsCard({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const { dataVersion } = useSync();
  const seasons = useAsync(async () => {
    const [results, seasonsById] = await Promise.all([client.getSeasons(puuid), fetchSeasonsById()]);
    const startOf = (result: SeasonResult) => Date.parse(seasonsById.get(result.seasonId)?.startTime ?? "") || 0;
    return [...results]
      .sort((left, right) => startOf(right) - startOf(left))
      .map((result) => ({ ...result, name: seasonName(seasonsById.get(result.seasonId), seasonsById) }));
  }, [client, puuid, dataVersion]);

  return (
    <Card title="Seasons">
      <AsyncContent state={seasons}>
        {(rows) => (
          <div className="row-stack">
            {rows.length === 0 && <p className="muted">No ranked acts yet</p>}
            {rows.map((season) => (
              <div key={season.seasonId} className="season-row">
                <div>
                  <strong>{season.name}</strong>
                  <div className="muted">
                    {season.games} games · {formatPercent(season.wins / season.games)} won
                  </div>
                </div>
                <div className="season-rank" data-tip="Act rank">
                  <RankBadge tier={season.actRankTier} size="small" />
                  <div>
                    <RankName tier={season.actRankTier} />
                    <div className="muted">
                      ended <RankName tier={season.finalTier} />
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </AsyncContent>
    </Card>
  );
}

export function ProfileView() {
  const client = useRiotClient();
  const navigator = useNavigator();
  const { dataVersion } = useSync();
  const profile = useAsync(
    () => Promise.all([client.getIdentity(), client.getRankedHistory(), fetchMapsByUrl()]),
    [client, dataVersion],
  );
  const insights = useAsync(() => client.getInsights(), [client, dataVersion]);

  return (
    <AsyncContent state={profile} skeletonRows={4}>
      {([identity, history, mapsByUrl]) => (
        <div className="stack">
          <section className="card profile-hero">
            <div className="profile-hero-bg">
              <PlayerCardArt cardId={identity.playerCardId} variant="wideArt" />
            </div>
            <RankHero identity={identity} latest={history[0]} />
            <SessionCard />
          </section>
        <div className="columns columns-wide-left">
          <div className="column">
            <AsyncContent state={insights}>{(data) => <InsightCards insights={data} />}</AsyncContent>
          </div>
          <div className="column">
            <Card title="Recent ranked" action={<IconButton icon="refresh" label="Refresh" onClick={profile.reload} />}>
              <div className="form-strip">
                {history.map((match) => (
                  <span key={match.matchId} className={match.rankedRatingEarned > 0 ? "form win" : "form loss"} />
                ))}
              </div>
              <div className="row-stack">
                {history.map((match) => {
                  const map = mapsByUrl.get(match.mapId);
                  return (
                    <RankedRow
                      key={match.matchId}
                      match={match}
                      mapName={map?.displayName ?? "Unknown map"}
                      mapImage={map?.listViewIcon}
                      onOpen={() => navigator.open({ kind: "match", matchId: match.matchId, focusPuuid: client.puuid })}
                    />
                  );
                })}
              </div>
            </Card>
            <SeasonsCard puuid={client.puuid} />
          </div>
        </div>
        </div>
      )}
    </AsyncContent>
  );
}
