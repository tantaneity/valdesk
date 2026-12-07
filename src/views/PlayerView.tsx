import { useState } from "react";

import { PLAYER_FULL_MATCHES, PLAYER_PREVIEW_MATCHES } from "../constants";
import { useAsync, useRiotClient } from "../hooks";
import { MatchHistory } from "./MatchesView";
import { RankHero, SeasonsCard } from "./ProfileView";
import { RoundStatsPanel } from "./StatsView";

export function PlayerView({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const history = useAsync(() => client.getRankedHistory(puuid), [client, puuid]);
  const [matchCount, setMatchCount] = useState(PLAYER_PREVIEW_MATCHES);
  const playerSync = useAsync(() => client.syncPlayer(puuid, matchCount), [client, puuid, matchCount]);
  const identity = useAsync(() => client.getIdentity(puuid), [client, puuid, playerSync.isLoading]);

  return (
    <div className="stack">
      <div className="columns">
        <RankHero identity={identity.data} latest={history.data?.[0]} />
        <SeasonsCard puuid={puuid} />
      </div>
      {playerSync.error && <p className="error-text">{playerSync.error}</p>}
      {playerSync.isLoading ? (
        <p className="empty-note">{matchCount === PLAYER_PREVIEW_MATCHES ? "Pulling their last matches…" : `Pulling up to ${matchCount} matches, this takes a minute…`}</p>
      ) : (
        <>
          <RoundStatsPanel puuid={puuid} />
          <MatchHistory puuid={puuid} emptyNote="No matches found for this player." />
          {matchCount < PLAYER_FULL_MATCHES && (
            <button className="text-button" onClick={() => setMatchCount(PLAYER_FULL_MATCHES)}>
              Load last {PLAYER_FULL_MATCHES} matches
            </button>
          )}
        </>
      )}
    </div>
  );
}
