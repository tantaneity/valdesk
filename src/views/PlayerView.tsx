import { useAsync, useRiotClient } from "../hooks";
import { MatchHistory } from "./MatchesView";
import { RankHero, SeasonsCard } from "./ProfileView";

export function PlayerView({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const history = useAsync(() => client.getRankedHistory(puuid), [client, puuid]);
  const playerSync = useAsync(() => client.syncPlayer(puuid), [client, puuid]);
  const name = useAsync(async () => (await client.getNames([puuid])).get(puuid) ?? null, [client, puuid]);

  return (
    <div className="stack">
      {name.data?.gameName && (
        <p className="match-heading">
          <strong>{name.data.gameName}</strong>
          <span className="muted">#{name.data.tagLine}</span>
        </p>
      )}
      <div className="columns">
        <RankHero latest={history.data?.[0]} meta={null} titleId={null} />
        <SeasonsCard puuid={puuid} />
      </div>
      {playerSync.error && <p className="error-text">{playerSync.error}</p>}
      {playerSync.isLoading ? (
        <p className="empty-note">Pulling their last matches…</p>
      ) : (
        <MatchHistory puuid={puuid} emptyNote="No matches found for this player." />
      )}
    </div>
  );
}
