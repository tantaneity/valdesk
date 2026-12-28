import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { COMPETITIVE_QUEUE, CURRENCY, ITEM_TYPE, MATCHMAKING_STATE, RANKED_HISTORY_SIZE } from "../constants";
import type {
  GunLoadout,
  Inventory,
  Loadout,
  LoadoutDraft,
  Insights,
  MatchRounds,
  RoundStats,
  RoundScore,
  SavedAccount,
  Teammate,
  LiveMatch,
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
  Wardrobe,
} from "./types";

type Service = "pd" | "glz" | "account";

const SYNC_PROGRESS_EVENT = "match-sync";
const NOT_FOUND_STATUS = "404";
const LOCKED_SELECTION = "locked";
const PLAYER_OFFLINE_ERROR = "PLAYER_DOES_NOT_EXIST";
const GAME_NOT_RUNNING_MESSAGE = "Launch VALORANT to see your party";
type Method = "GET" | "POST" | "PUT";

interface RawGun {
  ID: string;
  SkinID: string;
  SkinLevelID: string;
  ChromaID: string;
  CharmInstanceID?: string;
  CharmID?: string;
  CharmLevelID?: string;
  Attachments: unknown[];
}

interface RawFullLoadout {
  Guns: RawGun[];
  ActiveExpressions: { TypeID: string; AssetID: string }[];
  Identity: { PlayerCardID: string; PlayerTitleID: string } & Record<string, unknown>;
  Incognito: boolean;
}

interface RawEntitlements {
  Entitlements: { ItemID: string; InstanceID?: string }[];
}

function toGunLoadout(gun: RawGun): GunLoadout {
  const buddy =
    gun.CharmID && gun.CharmLevelID && gun.CharmInstanceID
      ? { buddyId: gun.CharmID, levelId: gun.CharmLevelID, instanceId: gun.CharmInstanceID }
      : null;
  return { weaponId: gun.ID, skinId: gun.SkinID, skinLevelId: gun.SkinLevelID, chromaId: gun.ChromaID, buddy };
}

function toRawGun(gun: GunLoadout, current: RawGun | undefined): RawGun {
  const charm = gun.buddy
    ? { CharmID: gun.buddy.buddyId, CharmLevelID: gun.buddy.levelId, CharmInstanceID: gun.buddy.instanceId }
    : {};
  return {
    ID: gun.weaponId,
    SkinID: gun.skinId,
    SkinLevelID: gun.skinLevelId,
    ChromaID: gun.chromaId,
    Attachments: current?.Attachments ?? [],
    ...charm,
  };
}

function toLoadout(raw: RawFullLoadout): Loadout {
  return {
    guns: raw.Guns.map(toGunLoadout),
    cardId: raw.Identity.PlayerCardID,
    titleId: raw.Identity.PlayerTitleID,
    expressions: raw.ActiveExpressions.map((expression) => ({ typeId: expression.TypeID, assetId: expression.AssetID })),
  };
}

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

interface RawLiveIdentity {
  Incognito?: boolean;
  AccountLevel?: number;
  HideAccountLevel?: boolean;
}

function visibleLevel(identity: RawLiveIdentity): number | null {
  return identity.HideAccountLevel ? null : (identity.AccountLevel ?? null);
}

interface RawPregameMatch {
  MapID: string;
  AllyTeam: {
    TeamID: string;
    Players: { Subject: string; CharacterID: string; CharacterSelectionState: string; PlayerIdentity: RawLiveIdentity }[];
  };
}

interface RawCoreGameMatch {
  MapID: string;
  Players: { Subject: string; TeamID: string; CharacterID: string; PlayerIdentity: RawLiveIdentity }[];
}

async function findCurrentMatchId(path: string): Promise<string | null> {
  try {
    return (await request<{ MatchID: string }>("glz", "GET", path)).MatchID;
  } catch (reason) {
    if (String(reason).startsWith(NOT_FOUND_STATUS)) return null;
    throw reason;
  }
}

interface RawName {
  Subject: string;
  GameName: string;
  TagLine: string;
}

interface RawLoadout {
  Identity: { PlayerCardID: string; PlayerTitleID: string; PreferredLevelBorderID?: string };
}

interface SavedPlayerCard {
  cardId: string;
  titleId: string;
  accountLevel: number;
  levelBorderId: string | null;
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

interface RawAlias {
  puuid: string;
}

const ALLY_SCORE_KEY = "partyOwnerMatchScoreAllyTeam";
const ENEMY_SCORE_KEY = "partyOwnerMatchScoreEnemyTeam";

function findNumber(value: unknown, key: string): number | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record[key] === "number") return record[key];
  for (const nested of Object.values(record)) {
    const found = findNumber(nested, key);
    if (found !== null) return found;
  }
  return null;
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

  async getIdentity(puuid = this.puuid): Promise<PlayerIdentity> {
    if (puuid !== this.puuid) return this.getOtherIdentity(puuid);
    const [names, loadout, accountXp] = await Promise.all([
      this.fetchNames([this.puuid]),
      request<RawLoadout>("pd", "GET", this.loadoutPath()),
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
      levelBorderId: loadout.Identity.PreferredLevelBorderID ?? null,
    };
  }

  private async getOtherIdentity(puuid: string): Promise<PlayerIdentity> {
    const [names, card] = await Promise.all([
      this.fetchNames([puuid]),
      invoke<SavedPlayerCard | null>("get_player_card", { puuid }),
    ]);
    const name = names.get(puuid);
    return {
      puuid,
      gameName: name?.GameName ?? "",
      tagLine: name?.TagLine ?? "",
      accountLevel: card?.accountLevel ?? 0,
      playerCardId: card?.cardId ?? "",
      playerTitleId: card?.titleId ?? "",
      levelBorderId: card?.levelBorderId ?? null,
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

  async getLiveMatch(): Promise<LiveMatch | null> {
    const coreGameId = await findCurrentMatchId(`/core-game/v1/players/${this.puuid}`);
    if (coreGameId) {
      const match = await request<RawCoreGameMatch>("glz", "GET", `/core-game/v1/matches/${coreGameId}`);
      const ownTeam = match.Players.find((player) => player.Subject === this.puuid)?.TeamID;
      return {
        matchId: coreGameId,
        phase: "ingame",
        mapId: match.MapID,
        players: match.Players.map((player) => ({
          puuid: player.Subject,
          teamId: player.TeamID,
          isAlly: player.TeamID === ownTeam,
          agentId: player.CharacterID.toLowerCase() || null,
          isAgentLocked: true,
          isNameHidden: player.PlayerIdentity.Incognito ?? false,
          accountLevel: visibleLevel(player.PlayerIdentity),
        })),
      };
    }
    const pregameId = await findCurrentMatchId(`/pregame/v1/players/${this.puuid}`);
    if (!pregameId) return null;
    const match = await request<RawPregameMatch>("glz", "GET", `/pregame/v1/matches/${pregameId}`);
    return {
      matchId: pregameId,
      phase: "pregame",
      mapId: match.MapID,
      players: match.AllyTeam.Players.map((player) => ({
        puuid: player.Subject,
        teamId: match.AllyTeam.TeamID,
        isAlly: true,
        agentId: player.CharacterID.toLowerCase() || null,
        isAgentLocked: player.CharacterSelectionState === LOCKED_SELECTION,
        isNameHidden: player.PlayerIdentity.Incognito ?? false,
        accountLevel: visibleLevel(player.PlayerIdentity),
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

  syncPlayer(puuid: string, matchCount: number): Promise<SyncReport> {
    return invoke<SyncReport>("sync_player_matches", { puuid, matchCount });
  }

  getInsights(): Promise<Insights> {
    return invoke<Insights>("get_insights");
  }

  getRoundStats(puuid: string, queueId: string | null): Promise<RoundStats> {
    return invoke<RoundStats>("get_round_stats", { puuid, queueId });
  }

  getMatchRounds(matchId: string, puuid: string): Promise<MatchRounds> {
    return invoke<MatchRounds>("get_match_rounds", { matchId, puuid });
  }

  getTeammates(puuid: string, queueId: string): Promise<Teammate[]> {
    return invoke<Teammate[]>("get_teammates", { puuid, queueId });
  }

  async getRoundScore(): Promise<RoundScore | null> {
    const encoded = await invoke<string | null>("get_own_presence");
    if (!encoded) return null;
    const presence: unknown = JSON.parse(atob(encoded));
    const ally = findNumber(presence, ALLY_SCORE_KEY);
    const enemy = findNumber(presence, ENEMY_SCORE_KEY);
    return ally === null || enemy === null ? null : { ally, enemy };
  }

  async findPlayer(gameName: string, tagLine: string): Promise<string | null> {
    const query = new URLSearchParams({ gameName, tagLine });
    const aliases = await request<RawAlias[]>("account", "GET", `/aliases/v1/aliases?${query}`);
    return aliases[0]?.puuid ?? null;
  }

  async getLoadout(): Promise<Loadout> {
    return toLoadout(await this.fetchRawLoadout());
  }

  async saveLoadout(loadout: Loadout): Promise<Loadout> {
    const current = await this.fetchRawLoadout();
    const currentGuns = new Map(current.Guns.map((gun) => [gun.ID, gun]));
    const body: RawFullLoadout = {
      Guns: loadout.guns.map((gun) => toRawGun(gun, currentGuns.get(gun.weaponId))),
      ActiveExpressions: loadout.expressions.map((expression) => ({
        TypeID: expression.typeId,
        AssetID: expression.assetId,
      })),
      Identity: { ...current.Identity, PlayerCardID: loadout.cardId, PlayerTitleID: loadout.titleId },
      Incognito: current.Incognito,
    };
    return toLoadout(await request<RawFullLoadout>("pd", "PUT", this.loadoutPath(), body));
  }

  async getInventory(): Promise<Inventory> {
    const [skinLevels, chromas, buddies, cards, titles, sprays] = await Promise.all(
      [
        ITEM_TYPE.skinLevel,
        ITEM_TYPE.skinChroma,
        ITEM_TYPE.buddy,
        ITEM_TYPE.playerCard,
        ITEM_TYPE.playerTitle,
        ITEM_TYPE.spray,
      ].map(
        (itemType) => request<RawEntitlements>("pd", "GET", `/store/v1/entitlements/${this.puuid}/${itemType}`),
      ),
    );
    const itemIds = (raw: RawEntitlements) => raw.Entitlements.map((entitlement) => entitlement.ItemID.toLowerCase());
    return {
      skinLevels: itemIds(skinLevels),
      chromas: itemIds(chromas),
      buddies: buddies.Entitlements.filter((entitlement) => entitlement.InstanceID).map((entitlement) => ({
        levelId: entitlement.ItemID.toLowerCase(),
        instanceId: entitlement.InstanceID ?? "",
      })),
      cards: itemIds(cards),
      titles: itemIds(titles),
      sprays: itemIds(sprays),
    };
  }

  shareWardrobe(wardrobe: Wardrobe): Promise<void> {
    return invoke("save_wardrobe", { puuid: this.puuid, wardrobe });
  }

  getLoadoutDrafts(): Promise<LoadoutDraft[]> {
    return invoke<LoadoutDraft[]>("list_loadout_drafts", { puuid: this.puuid });
  }

  removeLoadoutDraft(id: string): Promise<void> {
    return invoke("remove_loadout_draft", { puuid: this.puuid, id });
  }

  private loadoutPath(): string {
    return `/personalization/v3/players/${this.puuid}/playerloadout`;
  }

  private fetchRawLoadout(): Promise<RawFullLoadout> {
    return request<RawFullLoadout>("pd", "GET", this.loadoutPath());
  }

  private async fetchNames(puuids: string[]): Promise<Map<string, RawName>> {
    const names = await request<RawName[]>("pd", "PUT", "/name-service/v2/players", puuids);
    return new Map(names.map((name) => [name.Subject, name]));
  }
}

type SessionCommand = "riot_connect" | "riot_login" | "riot_switch";

async function openSession(command: SessionCommand, puuid?: string): Promise<LiveConnection> {
  const session = await invoke<SessionInfo>(command, { puuid: puuid ?? null });
  return { client: new LiveRiotClient(session.puuid), isWebLogin: session.isWebLogin };
}

export const connectLiveClient = () => openSession("riot_connect");
export const addLiveAccount = () => openSession("riot_login");
export const listLiveAccounts = () => invoke<SavedAccount[]>("list_accounts");
export const describeLiveAccount = (account: SavedAccount) => invoke<void>("describe_account", { account });
export const removeLiveAccount = (puuid: string) => invoke<void>("riot_logout", { puuid });

export async function switchLiveAccount(puuid: string): Promise<LiveConnection> {
  try {
    return await openSession("riot_switch", puuid);
  } catch (reason) {
    console.warn("saved login did not work, asking to sign in", reason);
    return openSession("riot_login", puuid);
  }
}
