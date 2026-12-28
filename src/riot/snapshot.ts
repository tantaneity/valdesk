import { fetchSeasonsById } from "./content";
import type { RiotClient } from "./types";

async function loadSnapshot(client: RiotClient, puuid: string) {
  const [history, seasons, seasonsById] = await Promise.all([
    client.getRankedHistory(puuid),
    client.getSeasons(puuid),
    fetchSeasonsById(),
  ]);
  const startOf = (seasonId: string) => Date.parse(seasonsById.get(seasonId)?.startTime ?? "") || 0;
  const currentAct = [...seasons].sort((left, right) => startOf(right.seasonId) - startOf(left.seasonId))[0];
  const peakTier = Math.max(0, ...seasons.map((season) => season.actRankTier));
  return { history, latest: history[0], currentAct, peakTier };
}

export type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;

const snapshotCache = new Map<string, Promise<Snapshot>>();

export function fetchSnapshot(client: RiotClient, puuid: string): Promise<Snapshot> {
  const cached = snapshotCache.get(puuid);
  if (cached) return cached;
  const pending = loadSnapshot(client, puuid);
  snapshotCache.set(puuid, pending);
  pending.catch(() => snapshotCache.delete(puuid));
  return pending;
}
