import { useAsync, useRiotClient } from "../hooks";
import { MatchHistory } from "./MatchesView";
import { RankHero, SeasonsCard } from "./ProfileView";
import { RoundStatsPanel } from "./StatsView";

export function PlayerView({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const history = useAsync(() => client.getRankedHistory(puuid), [client, puuid]);
  const playerSync = useAsync(() => client.syncPlayer(puuid), [client, puuid]);
  const identity = useAsync(() => client.getIdentity(puuid), [client, puuid]);

  return (
    <div className="stack">
      <div className="columns">
        <RankHero identity={identity.data} latest={history.data?.[0]} />
        <SeasonsCard puuid={puuid} />
      </div>
      {playerSync.error && <p className="error-text">{playerSync.error}</p>}
      {playerSync.isLoading ? (
        <p className="empty-note">Pulling their last matches…</p>
      ) : (
        <>
          <RoundStatsPanel puuid={puuid} />
          <MatchHistory puuid={puuid} emptyNote="No matches found for this player." />
        </>
      )}
    </div>
  );
}
