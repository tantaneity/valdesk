import { AsyncContent, Card, IconButton, PlayerCardArt, RankBadge, RankName } from "../components/ui";
import { formatRelative, formatSigned } from "../format";
import { useAsync, useRiotClient } from "../hooks";
import { fetchMapsByUrl, fetchPlayerTitle } from "../riot/content";
import type { PlayerIdentity, RankedUpdate } from "../riot/types";

function RankHero({ identity, latest }: { identity: PlayerIdentity; latest: RankedUpdate | undefined }) {
  const title = useAsync(() => fetchPlayerTitle(identity.playerTitleId), [identity.playerTitleId]);
  return (
    <section className="card hero">
      <div className="hero-head">
        <span>
          {identity.gameName}
          <span className="tag">#{identity.tagLine}</span>
        </span>
        <span className="muted">{title.data?.titleText}</span>
      </div>
      <div className="banner banner-tall">
        <PlayerCardArt cardId={identity.playerCardId} variant="wideArt" />
        <span className="level-pill">{identity.accountLevel}</span>
      </div>
      <div className="hero-rank">
        <RankBadge tier={latest?.tierAfter ?? 0} size="large" />
        <div>
          <RankName tier={latest?.tierAfter ?? 0} />
          <div className="muted">{latest ? `${latest.rankedRatingAfter} RR` : "Unrated"}</div>
        </div>
      </div>
    </section>
  );
}

function RecentForm({ history }: { history: RankedUpdate[] }) {
  const wins = history.filter((match) => match.rankedRatingEarned > 0).length;
  const netRating = history.reduce((total, match) => total + match.rankedRatingEarned, 0);
  return (
    <Card title={`Last ${history.length} ranked`}>
      <div className="form-strip">
        {history.map((match) => (
          <span key={match.matchId} className={match.rankedRatingEarned > 0 ? "form win" : "form loss"} />
        ))}
      </div>
      <div className="stat-row">
        <div>
          <strong>
            {wins}W {history.length - wins}L
          </strong>
          <small className="muted">record</small>
        </div>
        <div>
          <strong className={netRating >= 0 ? "gain" : "drop"}>{formatSigned(netRating)} RR</strong>
          <small className="muted">net</small>
        </div>
      </div>
    </Card>
  );
}

function MatchRow({ match, mapName, mapImage }: { match: RankedUpdate; mapName: string; mapImage: string | undefined }) {
  return (
    <div className="match-row">
      {mapImage && <img className="match-map" src={mapImage} alt="" />}
      <div className="match-info">
        <strong>{mapName}</strong>
        <small className="muted">Competitive · {formatRelative(match.startedAt)}</small>
      </div>
      <div className="match-result">
        <strong className={match.rankedRatingEarned >= 0 ? "gain" : "drop"}>{formatSigned(match.rankedRatingEarned)}</strong>
        <small className="muted">{match.rankedRatingAfter} RR</small>
      </div>
      <RankBadge tier={match.tierAfter} size="small" />
    </div>
  );
}

export function ProfileView() {
  const client = useRiotClient();
  const profile = useAsync(
    () => Promise.all([client.getIdentity(), client.getRankedHistory(), fetchMapsByUrl()]),
    [client],
  );

  return (
    <AsyncContent state={profile} skeletonRows={4}>
      {([identity, history, mapsByUrl]) => (
        <div className="columns">
          <div className="column">
            <RankHero identity={identity} latest={history[0]} />
            <RecentForm history={history} />
          </div>
          <div className="column">
            <Card title="Matches" action={<IconButton icon="refresh" label="Refresh matches" onClick={profile.reload} />}>
              <div className="row-stack">
                {history.map((match) => {
                  const map = mapsByUrl.get(match.mapId);
                  return (
                    <MatchRow
                      key={match.matchId}
                      match={match}
                      mapName={map?.displayName ?? "Unknown map"}
                      mapImage={map?.listViewIcon}
                    />
                  );
                })}
              </div>
            </Card>
          </div>
        </div>
      )}
    </AsyncContent>
  );
}
