import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { COMPETITIVE_QUEUE, CURRENCY, MATCHMAKING_STATE, RANKED_HISTORY_SIZE } from "../constants";
import type {
  Insights,
  MatchRow,
  MissionProgress,
  Party,
  PlayerIdentity,
  PlayerName,
  RankedUpdate,
  RiotClient,
  SeasonResult,
  StoreOffer,
  Storefront,
  SyncProgress,
  SyncReport,
  Wallet,
} from "./types";

type Service = "pd" | "glz";

const SYNC_PROGRESS_EVENT = "match-sync";
const PLAYER_OFFLINE_ERROR = "PLAYER_DOES_NOT_EXIST";
const GAME_NOT_RUNNING_MESSAGE = "Launch VALORANT to see your party";
type Method = "GET" | "POST" | "PUT";

interface SessionInfo {
  puuid: string;
  region: string;
  shard: string;
  isWebLogin: boolean;
}

export interface LiveConnection {
  client: RiotClient;
  isWebLogin: boolean;
}

interface RawOffer {
  Cost: Record<string, number>;
  Rewards: { ItemID: string }[];
}

interface RawStorefront {
  SkinsPanelLayout: {
    SingleItemStoreOffers: RawOffer[];
    SingleItemOffersRemainingDurationInSeconds: number;
  };
  BonusStore?: {
    BonusStoreOffers: { Offer: RawOffer; DiscountPercent: number; DiscountCosts: Record<string, number> }[];
  };
}

interface RawSeasonInfo {
  SeasonID: string;
  NumberOfGames: number;
  NumberOfWinsWithPlacements: number;
  Rank: number;
  CompetitiveTier: number;
}

interface RawPlayerMmr {
  QueueSkills?: Record<string, { SeasonalInfoBySeasonID?: Record<string, RawSeasonInfo> | null } | undefined>;
}

interface RawName {
  Subject: string;
  GameName: string;
  TagLine: string;
}

interface RawLoadout {
  Identity: { PlayerCardID: string; PlayerTitleID: string };
}

interface RawAccountXp {
  Progress: { Level: number };
}

interface RawCompetitiveUpdates {
  Matches: {
    MatchID: string;
    MapID: string;
    MatchStartTime: number;
    TierAfterUpdate: number;
    RankedRatingAfterUpdate: number;
    RankedRatingEarned: number;
  }[];
}

interface RawParty {
  ID: string;
  State: string;
  MatchmakingData: { QueueID: string };
  Members: {
    Subject: string;
    IsOwner?: boolean;
    IsReady: boolean;
    CompetitiveTier: number;
    PlayerIdentity: { PlayerCardID: string; AccountLevel: number };
  }[];
}

interface RawContracts {
  Missions: { ID: string; Objectives: Record<string, number> | null; Complete: boolean }[];
}

function request<T>(service: Service, method: Method, path: string, body?: unknown): Promise<T> {
  return invoke<T>("riot_request", { service, method, path, body: body ?? null });
}

function toStoreOffer(offer: RawOffer): StoreOffer {
  return {
    itemId: offer.Rewards[0]?.ItemID ?? "",
    cost: offer.Cost[CURRENCY.valorantPoints] ?? 0,
    discountedCost: null,
    discountPercent: null,
  };
}

function sumObjectives(objectives: Record<string, number> | null): number {
  return Object.values(objectives ?? {}).reduce((total, value) => total + value, 0);
}

class LiveRiotClient implements RiotClient {
  readonly isDemo = false;
  readonly puuid: string;

  constructor(puuid: string) {
    this.puuid = puuid;
  }

  async getIdentity(): Promise<PlayerIdentity> {
    const [names, loadout, accountXp] = await Promise.all([
      this.fetchNames([this.puuid]),
      request<RawLoadout>("pd", "GET", `/personalization/v3/players/${this.puuid}/playerloadout`),
      request<RawAccountXp>("pd", "GET", `/account-xp/v1/players/${this.puuid}`),
    ]);
    const name = names.get(this.puuid);
    return {
      puuid: this.puuid,
      gameName: name?.GameName ?? "",
      tagLine: name?.TagLine ?? "",
      accountLevel: accountXp.Progress.Level,
      playerCardId: loadout.Identity.PlayerCardID,
      playerTitleId: loadout.Identity.PlayerTitleID,
    };
  }

  async getWallet(): Promise<Wallet> {
    const { Balances } = await request<{ Balances: Record<string, number> }>(
      "pd",
      "GET",
      `/store/v1/wallet/${this.puuid}`,
    );
    return {
      valorantPoints: Balances[CURRENCY.valorantPoints] ?? 0,
      radianite: Balances[CURRENCY.radianite] ?? 0,
      kingdomCredits: Balances[CURRENCY.kingdomCredits] ?? 0,
    };
  }

  async getStorefront(): Promise<Storefront> {
    const raw = await request<RawStorefront>("pd", "POST", `/store/v3/storefront/${this.puuid}`, {});
    const nightMarket = (raw.BonusStore?.BonusStoreOffers ?? []).map((bonus) => ({
      ...toStoreOffer(bonus.Offer),
      discountedCost: bonus.DiscountCosts[CURRENCY.valorantPoints] ?? null,
      discountPercent: bonus.DiscountPercent,
    }));
    return {
      daily: raw.SkinsPanelLayout.SingleItemStoreOffers.map(toStoreOffer),
      dailyResetsInSeconds: raw.SkinsPanelLayout.SingleItemOffersRemainingDurationInSeconds,
      nightMarket,
    };
  }

  async getRankedHistory(puuid = this.puuid): Promise<RankedUpdate[]> {
    const query = `startIndex=0&endIndex=${RANKED_HISTORY_SIZE}&queue=${COMPETITIVE_QUEUE}`;
    const { Matches } = await request<RawCompetitiveUpdates>(
      "pd",
      "GET",
      `/mmr/v1/players/${puuid}/competitiveupdates?${query}`,
    );
    return Matches.map((match) => ({
      matchId: match.MatchID,
      mapId: match.MapID,
      startedAt: match.MatchStartTime,
      tierAfter: match.TierAfterUpdate,
      rankedRatingAfter: match.RankedRatingAfterUpdate,
      rankedRatingEarned: match.RankedRatingEarned,
    }));
  }

  async getSeasons(puuid = this.puuid): Promise<SeasonResult[]> {
    const raw = await request<RawPlayerMmr>("pd", "GET", `/mmr/v1/players/${puuid}`);
    const seasons = raw.QueueSkills?.[COMPETITIVE_QUEUE]?.SeasonalInfoBySeasonID ?? {};
    return Object.values(seasons)
      .filter((season) => season.NumberOfGames > 0)
      .map((season) => ({
        seasonId: season.SeasonID,
        games: season.NumberOfGames,
        wins: season.NumberOfWinsWithPlacements,
        actRankTier: season.Rank,
        finalTier: season.CompetitiveTier,
      }));
  }

  async getParty(): Promise<Party> {
    const { CurrentPartyID } = await request<{ CurrentPartyID: string }>(
      "glz",
      "GET",
      `/parties/v1/players/${this.puuid}`,
    ).catch((reason: unknown) => {
      throw String(reason).includes(PLAYER_OFFLINE_ERROR) ? new Error(GAME_NOT_RUNNING_MESSAGE) : reason;
    });
    const party = await request<RawParty>("glz", "GET", `/parties/v1/parties/${CurrentPartyID}`);
    const names = await this.fetchNames(party.Members.map((member) => member.Subject));
    return {
      id: party.ID,
      queueId: party.MatchmakingData.QueueID,
      isQueueing: party.State === MATCHMAKING_STATE,
      members: party.Members.map((member) => ({
        puuid: member.Subject,
        gameName: names.get(member.Subject)?.GameName ?? "",
        tagLine: names.get(member.Subject)?.TagLine ?? "",
        playerCardId: member.PlayerIdentity.PlayerCardID,
        accountLevel: member.PlayerIdentity.AccountLevel,
        competitiveTier: member.CompetitiveTier,
        isOwner: member.IsOwner ?? false,
        isReady: member.IsReady,
      })),
    };
  }

  async setQueueing(partyId: string, shouldQueue: boolean): Promise<void> {
    const action = shouldQueue ? "join" : "leave";
    await request("glz", "POST", `/parties/v1/parties/${partyId}/matchmaking/${action}`);
  }

  async getMissions(): Promise<MissionProgress[]> {
    const { Missions } = await request<RawContracts>("pd", "GET", `/contracts/v1/contracts/${this.puuid}`);
    return Missions.map((mission) => ({
      missionId: mission.ID,
      progress: sumObjectives(mission.Objectives),
      isComplete: mission.Complete,
    }));
  }

  async syncMatches(onProgress: (progress: SyncProgress) => void): Promise<SyncReport> {
    const stopListening = await listen<SyncProgress>(SYNC_PROGRESS_EVENT, (event) => onProgress(event.payload));
    try {
      return await invoke<SyncReport>("sync_matches");
    } finally {
      stopListening();
    }
  }

  getMatches(limit: number, puuid?: string): Promise<MatchRow[]> {
    return invoke<MatchRow[]>("list_matches", { limit, puuid: puuid ?? null });
  }

  getScoreboard(matchId: string): Promise<MatchRow[]> {
    return invoke<MatchRow[]>("get_scoreboard", { matchId });
  }

  async getNames(puuids: string[]): Promise<Map<string, PlayerName>> {
    const names = await this.fetchNames(puuids);
    return new Map(
      [...names].map(([puuid, name]) => [puuid, { gameName: name.GameName, tagLine: name.TagLine }]),
    );
  }

  syncPlayer(puuid: string): Promise<SyncReport> {
    return invoke<SyncReport>("sync_player_matches", { puuid });
  }

  getInsights(): Promise<Insights> {
    return invoke<Insights>("get_insights");
  }

  private async fetchNames(puuids: string[]): Promise<Map<string, RawName>> {
    const names = await request<RawName[]>("pd", "PUT", "/name-service/v2/players", puuids);
    return new Map(names.map((name) => [name.Subject, name]));
  }
}

async function openSession(command: "riot_connect" | "riot_login"): Promise<LiveConnection> {
  const session = await invoke<SessionInfo>(command);
  return { client: new LiveRiotClient(session.puuid), isWebLogin: session.isWebLogin };
}

export const connectLiveClient = () => openSession("riot_connect");
export const signInWithRiot = () => openSession("riot_login");
export const signOutFromRiot = () => invoke<void>("riot_logout");
