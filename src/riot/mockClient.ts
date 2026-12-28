import { ITEM_TYPE, SPRAY_SLOTS, WEEKLY_MISSION_TYPE } from "../constants";
import {
  fetchAgents,
  fetchBuddies,
  fetchMaps,
  fetchMissions,
  fetchPlayerCards,
  fetchPlayerTitles,
  fetchSeasons,
  fetchSkins,
  fetchSprays,
  fetchWeapons,
} from "./content";
import { ownedSkins } from "./loadout";
import type {
  Buy,
  Inventory,
  Loadout,
  LoadoutDraft,
  Insights,
  MatchRounds,
  RoundFacts,
  RoundStats,
  RoundScore,
  Teammate,
  LiveMatch,
  MatchRow,
  MissionProgress,
  Party,
  PartyMember,
  PlayerIdentity,
  RankedUpdate,
  PlayerName,
  RiotClient,
  SeasonResult,
  SavedAccount,
  Storefront,
  SyncProgress,
  SyncReport,
  Wallet,
} from "./types";

const DEMO_PUUID = "demo-player";
const DEMO_PLAYER_CARD_ID = "ab5a453a-f726-4e04-b277-f30d56a8b152";
const DEMO_TITLE_ID = "e3647f4c-40ce-6a9b-3be7-3987cac91aeb";
const DAILY_PRICES = [1775, 1275, 2175, 875];
const NIGHT_MARKET_PRICES = [2175, 1775, 1275, 1775, 875, 1275];
const NIGHT_MARKET_DISCOUNTS = [34, 21, 45, 17, 29, 38];
const DAILY_OFFER_COUNT = DAILY_PRICES.length;
const SKIN_PICK_STRIDE = 37;
const CARD_PICK_STRIDE = 53;
const HOURS_UNTIL_RESET = 13.4;
const SECONDS_PER_HOUR = 3600;
const RR_DELTAS = [21, -17, 18, 24, -16, 16, -19, 22, 17, -20];
const IMMORTAL_3_TIER = 26;
const RADIANT_TIER = 27;
const DEMO_LOBBY_TIER_OFFSETS = [0, -1, 1, -2, 0, 1, -1, 0, -2, -1];
const DEMO_LOBBY_RR_SPREAD = 37;
const DEMO_RADIANT_BASE_RR = 450;
const DEMO_LOBBY_GAMES_SPREAD = 29;
const DEMO_LOBBY_WIN_RATE_SHIFTS = [0, -0.04, 0.02, 0.04, -0.02, 0, 0.02, -0.04, 0.04, -0.02];
const DEMO_SMURF_PLAYER = 6;
const DEMO_UNDERRANKED_PLAYER = 3;
const DEMO_STRONG_PLAYER_RR_BONUS = 4;
const DEMO_SMURF_LEVEL = 34;
const DEMO_LOWEST_LEVEL = 87;
const DEMO_LEVEL_STEP = 41;
const DEMO_LOBBY_PLAYER_PATTERN = /^demo-player-(\d+)$/;
const RR_PER_TIER = 100;
const STARTING_RR = 47;
const MATCH_GAP_MS = 0.75 * SECONDS_PER_HOUR * 1000;
const WEEKLY_PROGRESS_SHARE = [0.66, 0.4, 1];

const DEMO_MATCH_COUNT = 24;
const DEMO_HALF = 12;
const DEMO_TEAMMATE_GAMES = [
  [11, 7],
  [6, 2],
  [4, 3],
];
const DEMO_ROUND_STRIDE = 7;
const DEMO_TOP_KAST = 0.82;
const DEMO_KAST_STEP = 0.03;
const DEMO_KAST_LEVELS = 6;
const DEMO_ROUND_RESULTS = ["Elimination", "Defuse", "Elimination", "Detonate", "Elimination", ""];
const DEMO_ROUND_BUYS: Buy[] = ["eco", "half", "full", "full", "full", "half", "eco", "full"];
const DEMO_VANDAL = "9c82e19d-4575-0200-1a81-3eacf00cf872";
const DEMO_SKIN_STRIDE = 3;
const DEMO_DRAFT_AGENT = "Reyna";
const DEMO_DRAFT_VARIANT = 1;
const DEMO_OWNED_COUNT = 40;
const DEMO_LOADOUTS = [800, 4400, 1900, 4600, 3900, 4700, 2600, 4500, 4800, 1200, 4400, 4900];
const DEMO_BANKS = [0, 1200, 3800, 900, 2100, 3400, 4600, 1500, 2800, 5200, 700, 3100];
const DEMO_ENEMY_ECONOMY_SHIFT = 5;

function demoEconomy(round: number, shift: number) {
  const index = (round + shift) % DEMO_LOADOUTS.length;
  return { loadout: DEMO_LOADOUTS[index], bank: DEMO_BANKS[index] };
}

const DEMO_FOUND_PLAYER = "demo-player-3";
const DEMO_MAP_SAMPLE = 40;
const DEMO_SIDE_ROUNDS = 60;
const DEMO_SIDE_SWING = 6;

const DEMO_ROUND_STATS: Omit<RoundStats, "maps" | "matchKast"> = {
  matches: 24,
  rounds: 498,
  kastRounds: 361,
  deaths: 352,
  tradedDeaths: 91,
  sides: [
    { key: "attack", rounds: 251, won: 118 },
    { key: "defense", rounds: 247, won: 136 },
  ],
  openings: [
    { key: "myKill", rounds: 61, won: 44 },
    { key: "teamKill", rounds: 189, won: 121 },
    { key: "myDeath", rounds: 48, won: 15 },
    { key: "teamDeath", rounds: 200, won: 74 },
  ],
  economy: [
    { key: "pistol", rounds: 48, won: 27 },
    { key: "eco", rounds: 52, won: 9 },
    { key: "half", rounds: 131, won: 58 },
    { key: "full", rounds: 267, won: 160 },
  ],
  clutches: [
    { key: "1", rounds: 14, won: 8 },
    { key: "2", rounds: 11, won: 3 },
    { key: "3", rounds: 8, won: 1 },
    { key: "4", rounds: 5, won: 0 },
    { key: "5", rounds: 2, won: 0 },
  ],
  multikills: [
    { key: "2", rounds: 71, won: 49 },
    { key: "3", rounds: 26, won: 22 },
    { key: "4", rounds: 7, won: 7 },
    { key: "5", rounds: 1, won: 1 },
  ],
  weapons: [
    { item: DEMO_VANDAL, kills: 231 },
    { item: "ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a", kills: 64 },
    { item: "e336c6b8-418d-9340-d77f-7a9e4cfe0702", kills: 38 },
    { item: "462080d1-4035-2937-7c09-27aa2a5c27a7", kills: 27 },
    { item: "1baa85b4-4c70-1284-64bb-6481dfc3bb4e", kills: 22 },
    { item: "a03b24d3-4319-996d-0f8c-94bbfba1dfc7", kills: 9 },
    { item: "ability", kills: 8 },
  ],
};
const DEMO_AGENT_POOL = 4;
const DEMO_SYNC_STEP_MS = 120;
const DEMO_SYNC_STEPS = 6;
const ROUNDS_TO_WIN = 13;
const DEMO_KILLS = [22, 14, 19, 9, 25, 17, 12, 20, 16, 11, 23, 15];
const DEMO_DEATHS = [15, 17, 13, 18, 14, 16, 19, 12, 17, 15, 13, 18];
const DEMO_ROUNDS_LOST = [7, 13, 9, 13, 4, 11, 13, 10, 13, 8, 6, 13];

const DEMO_INSIGHTS: Omit<Insights, "progress"> = {
  rankedGames: 87,
  current: { tier: IMMORTAL_3_TIER, rr: STARTING_RR },
  mmr: {
    gamesUsed: 30,
    winRate: 0.57,
    averageGain: 21.4,
    averageLoss: 15.2,
    balance: 6.2,
    verdict: "above",
    expectedRrPerGame: 5.7,
    targets: [
      { tier: RADIANT_TIER, rrNeeded: 153, reachProbability: 0.81, medianGames: 27, lowGames: 15, highGames: 52 },
    ],
  },
  tilt: {
    baseWinRate: 0.54,
    byLossStreak: [
      { label: "0", games: 49, wins: 30, smoothedWinRate: 0.61 },
      { label: "1", games: 21, wins: 11, smoothedWinRate: 0.52 },
      { label: "2", games: 10, wins: 3, smoothedWinRate: 0.37 },
      { label: "3+", games: 7, wins: 2, smoothedWinRate: 0.37 },
    ],
    bySessionGame: [
      { label: "1", games: 28, wins: 17, smoothedWinRate: 0.6 },
      { label: "2", games: 24, wins: 14, smoothedWinRate: 0.57 },
      { label: "3", games: 17, wins: 9, smoothedWinRate: 0.53 },
      { label: "4", games: 10, wins: 4, smoothedWinRate: 0.44 },
      { label: "5+", games: 8, wins: 3, smoothedWinRate: 0.42 },
    ],
    nextGame: { lossStreak: 2, sessionGame: 4, winProbability: 0.41, shouldTakeBreak: true },
  },
};

const DEMO_LOBBY_SIZE = 10;
const DEMO_SELF_NAME = "tantaneity";
const DEMO_LOBBY_NAMES = [
  `${DEMO_SELF_NAME}#EUW`,
  "nightjar#EUW",
  "kuro#7712",
  "paperplane#lfg",
  "lowtide#EUW",
  "solace#EU1",
  "drift#2049",
  "glasswing#000",
  "maple#owo",
  "ember#rad",
];
const DEMO_HIDDEN_PLAYER = 7;
const DEMO_TEAMS = ["Blue", "Red"] as const;
const ACT_SEASON_TYPE = "EAresSeasonType::Act";
const DEMO_SEASONS = [
  { games: 112, wins: 61, actRankTier: 24, finalTier: 24 },
  { games: 204, wins: 108, actRankTier: 25, finalTier: 25 },
  { games: 96, wins: 54, actRankTier: 27, finalTier: 26 },
  { games: 151, wins: 80, actRankTier: 26, finalTier: 26 },
];

const DEMO_PARTY_MATES = [
  { gameName: "Secret Agent", tagLine: "Riot", competitiveTier: 25, isReady: true, accountLevel: 212 },
  { gameName: "Kayo Main", tagLine: "EUW", competitiveTier: RADIANT_TIER, isReady: false, accountLevel: 341 },
];

function pickEvery<T>(items: T[], stride: number, count: number): T[] {
  return Array.from({ length: count }, (_, index) => items[(index * stride) % items.length]);
}

function demoLobbyIndex(puuid?: string): number {
  return Number(puuid?.match(DEMO_LOBBY_PLAYER_PATTERN)?.[1] ?? 0);
}

function demoAccountLevel(lobbyIndex: number): number {
  return lobbyIndex === DEMO_SMURF_PLAYER ? DEMO_SMURF_LEVEL : DEMO_LOWEST_LEVEL + lobbyIndex * DEMO_LEVEL_STEP;
}

function demoTierOffset(lobbyIndex: number): number {
  return DEMO_LOBBY_TIER_OFFSETS[lobbyIndex % DEMO_LOBBY_TIER_OFFSETS.length];
}

function buildRankedHistory(mapUrls: string[], lobbyIndex = 0): RankedUpdate[] {
  let tier = Math.min(IMMORTAL_3_TIER + demoTierOffset(lobbyIndex), RADIANT_TIER);
  let rankedRating = (STARTING_RR + lobbyIndex * DEMO_LOBBY_RR_SPREAD) % RR_PER_TIER;
  const now = Date.now();
  const isStrong = lobbyIndex === DEMO_SMURF_PLAYER || lobbyIndex === DEMO_UNDERRANKED_PLAYER;
  const bonus = isStrong ? DEMO_STRONG_PLAYER_RR_BONUS : 0;
  const deltas = RR_DELTAS.map((_, index) => RR_DELTAS[(index + lobbyIndex) % RR_DELTAS.length] + bonus);
  return deltas.map((rankedRatingEarned, index) => {
    const update: RankedUpdate = {
      matchId: `demo-match-${index}`,
      mapId: mapUrls[index % mapUrls.length],
      startedAt: now - index * MATCH_GAP_MS,
      tierAfter: tier,
      rankedRatingAfter: rankedRating,
      rankedRatingEarned,
    };
    rankedRating -= rankedRatingEarned;
    if (rankedRating < 0) {
      tier -= 1;
      rankedRating += RR_PER_TIER;
    }
    if (rankedRating >= RR_PER_TIER) {
      tier += 1;
      rankedRating -= RR_PER_TIER;
    }
    return update;
  });
}

async function buildDemoInventory(): Promise<Inventory> {
  const [weapons, buddies, cards, titles, sprays] = await Promise.all([
    fetchWeapons(),
    fetchBuddies(),
    fetchPlayerCards(),
    fetchPlayerTitles(),
    fetchSprays(),
  ]);
  const ownedSkins = weapons.flatMap((weapon) =>
    weapon.skins.filter((skin, index) => skin.uuid !== weapon.defaultSkinUuid && index % DEMO_SKIN_STRIDE === 0),
  );
  return {
    skinLevels: ownedSkins.flatMap((skin) => skin.levels.map((level) => level.uuid)),
    chromas: ownedSkins.flatMap((skin) => skin.chromas.map((chroma) => chroma.uuid)),
    buddies: buddies.slice(0, DEMO_OWNED_COUNT).map((buddy, index) => ({
      levelId: buddy.levels[0].uuid,
      instanceId: `demo-buddy-${index}`,
    })),
    cards: cards.slice(0, DEMO_OWNED_COUNT).map((card) => card.uuid),
    titles: titles.slice(0, DEMO_OWNED_COUNT).map((title) => title.uuid),
    sprays: sprays.slice(0, DEMO_OWNED_COUNT).map((spray) => spray.uuid),
  };
}

async function buildDemoDrafts(): Promise<LoadoutDraft[]> {
  const [weapons, agents, inventory] = await Promise.all([fetchWeapons(), fetchAgents(), buildDemoInventory()]);
  const guns = weapons.map((weapon) => {
    const owned = ownedSkins(weapon, inventory);
    const skin = owned.find((candidate) => candidate.chromas.length > DEMO_DRAFT_VARIANT) ?? owned[0];
    const chroma = skin.chromas[DEMO_DRAFT_VARIANT] ?? skin.chromas[0];
    return { weaponId: weapon.uuid, skinId: skin.uuid, chromaId: chroma.uuid };
  });
  const agentIds = agents.filter((agent) => agent.displayName === DEMO_DRAFT_AGENT).map((agent) => agent.uuid.toLowerCase());
  return [{ id: "1", createdAt: Date.now(), name: `${DEMO_DRAFT_AGENT} set`, agentIds, isForAllAgents: false, guns }];
}

async function buildDemoLoadout(): Promise<Loadout> {
  const [weapons, cards, titles, sprays] = await Promise.all([
    fetchWeapons(),
    fetchPlayerCards(),
    fetchPlayerTitles(),
    fetchSprays(),
  ]);
  const guns = weapons.map((weapon) => {
    const skin = weapon.skins.find((candidate) => candidate.uuid === weapon.defaultSkinUuid) ?? weapon.skins[0];
    return {
      weaponId: weapon.uuid,
      skinId: skin.uuid,
      skinLevelId: skin.levels[0].uuid,
      chromaId: skin.chromas[0].uuid,
      buddy: null,
    };
  });
  const expressions = sprays
    .slice(0, SPRAY_SLOTS)
    .map((spray) => ({ typeId: ITEM_TYPE.spray, assetId: spray.uuid }));
  return { guns, cardId: cards[0].uuid, titleId: titles[0].uuid, expressions };
}

export const DEMO_ACCOUNTS: SavedAccount[] = [
  { puuid: DEMO_PUUID, gameName: DEMO_SELF_NAME, tagLine: "", cardId: DEMO_PLAYER_CARD_ID },
  { puuid: "demo-second", gameName: "warmup only", tagLine: "alt", cardId: "9fb348bc-41a0-91ad-8a3e-818035c4e561" },
];
const DEMO_CASUAL_QUEUES = ["unrated", "hurm", "deathmatch", "swiftplay", "hurm"];
const DEMO_CASUAL_MATCH_COUNT = 30;
const DEMO_SINGLE_ROUND_QUEUES = new Set(["hurm", "deathmatch"]);
const DEMO_TOTAL_MATCHES = DEMO_MATCH_COUNT + DEMO_CASUAL_MATCH_COUNT;

const demoQueue = (index: number) =>
  index < DEMO_MATCH_COUNT ? "competitive" : DEMO_CASUAL_QUEUES[index % DEMO_CASUAL_QUEUES.length];

const DEMO_LIVE_MATCH_ID = "demo-live";
const DEMO_ROUND_SCORE = { ally: 5, enemy: 3 };

export class MockRiotClient implements RiotClient {
  readonly isDemo = true;
  readonly puuid: string;
  private isQueueing = false;
  private loadout: Promise<Loadout> | null = null;
  private drafts: Promise<LoadoutDraft[]> | null = null;

  constructor(private readonly account: SavedAccount = DEMO_ACCOUNTS[0]) {
    this.puuid = account.puuid;
  }

  getLoadout(): Promise<Loadout> {
    this.loadout ??= buildDemoLoadout();
    return this.loadout;
  }

  async saveLoadout(loadout: Loadout): Promise<Loadout> {
    this.loadout = Promise.resolve(loadout);
    return loadout;
  }

  getInventory(): Promise<Inventory> {
    return buildDemoInventory();
  }

  async shareWardrobe(): Promise<void> {}

  getLoadoutDrafts(): Promise<LoadoutDraft[]> {
    this.drafts ??= buildDemoDrafts();
    return this.drafts;
  }

  async removeLoadoutDraft(id: string): Promise<void> {
    const drafts = await this.getLoadoutDrafts();
    this.drafts = Promise.resolve(drafts.filter((draft) => draft.id !== id));
  }

  async getIdentity(): Promise<PlayerIdentity> {
    return {
      puuid: this.puuid,
      gameName: this.account.gameName,
      tagLine: this.account.tagLine,
      accountLevel: 287,
      playerCardId: this.account.cardId,
      playerTitleId: DEMO_TITLE_ID,
      levelBorderId: null,
    };
  }

  async getWallet(): Promise<Wallet> {
    return { valorantPoints: 1340, radianite: 85, kingdomCredits: 7420 };
  }

  async getStorefront(): Promise<Storefront> {
    const skins = (await fetchSkins()).filter((skin) => skin.contentTierUuid && skin.levels[0]?.displayIcon);
    const picked = pickEvery(skins, SKIN_PICK_STRIDE, DAILY_OFFER_COUNT + NIGHT_MARKET_PRICES.length);
    const daily = picked.slice(0, DAILY_OFFER_COUNT).map((skin, index) => ({
      itemId: skin.levels[0].uuid,
      cost: DAILY_PRICES[index],
      discountedCost: null,
      discountPercent: null,
    }));
    const nightMarket = picked.slice(DAILY_OFFER_COUNT).map((skin, index) => {
      const cost = NIGHT_MARKET_PRICES[index];
      const discountPercent = NIGHT_MARKET_DISCOUNTS[index];
      return {
        itemId: skin.levels[0].uuid,
        cost,
        discountPercent,
        discountedCost: Math.round(cost * (1 - discountPercent / 100)),
      };
    });
    return { daily, dailyResetsInSeconds: HOURS_UNTIL_RESET * SECONDS_PER_HOUR, nightMarket };
  }

  async getRankedHistory(puuid?: string): Promise<RankedUpdate[]> {
    const competitiveMaps = (await fetchMaps()).filter((map) => map.tacticalDescription);
    return buildRankedHistory(
      competitiveMaps.map((map) => map.mapUrl),
      demoLobbyIndex(puuid),
    ).map((update) =>
      update.tierAfter === RADIANT_TIER
        ? { ...update, rankedRatingAfter: update.rankedRatingAfter + DEMO_RADIANT_BASE_RR }
        : update,
    );
  }

  async getSeasons(puuid?: string): Promise<SeasonResult[]> {
    const lobbyIndex = demoLobbyIndex(puuid);
    const tierOffset = demoTierOffset(lobbyIndex);
    const startedActs = (await fetchSeasons())
      .filter((season) => season.type === ACT_SEASON_TYPE && Date.parse(season.startTime) < Date.now())
      .slice(-DEMO_SEASONS.length);
    return startedActs.map((act, index) => {
      const season = DEMO_SEASONS[index];
      const games = season.games + ((lobbyIndex * DEMO_LOBBY_GAMES_SPREAD) % season.games);
      const winRate = season.wins / season.games + DEMO_LOBBY_WIN_RATE_SHIFTS[lobbyIndex % DEMO_LOBBY_WIN_RATE_SHIFTS.length];
      return {
        seasonId: act.uuid,
        games,
        wins: Math.round(games * winRate),
        actRankTier: Math.min(season.actRankTier + tierOffset, RADIANT_TIER),
        finalTier: Math.min(season.finalTier + tierOffset, RADIANT_TIER),
      };
    });
  }

  async getParty(): Promise<Party> {
    const [identity, cards] = await Promise.all([this.getIdentity(), this.pickCards(DEMO_PARTY_MATES.length + 1)]);
    const self: PartyMember = {
      puuid: identity.puuid,
      gameName: identity.gameName,
      tagLine: identity.tagLine,
      playerCardId: identity.playerCardId,
      accountLevel: identity.accountLevel,
      competitiveTier: IMMORTAL_3_TIER,
      isOwner: true,
      isReady: true,
    };
    const mates = DEMO_PARTY_MATES.map((mate, index) => ({
      ...mate,
      puuid: `demo-mate-${index}`,
      playerCardId: cards[index + 1].uuid,
      isOwner: false,
    }));
    return { id: "demo-party", queueId: "competitive", isQueueing: this.isQueueing, members: [self, ...mates] };
  }

  async getLiveMatch(): Promise<LiveMatch | null> {
    const [maps, agents] = await Promise.all([fetchMaps(), fetchAgents()]);
    const map = maps.find((candidate) => candidate.tacticalDescription) ?? maps[0];
    return {
      matchId: DEMO_LIVE_MATCH_ID,
      phase: "ingame",
      mapId: map.mapUrl,
      players: Array.from({ length: DEMO_LOBBY_SIZE }, (_, index) => {
        const isAlly = index < DEMO_LOBBY_SIZE / 2;
        return {
          puuid: index === 0 ? this.puuid : `demo-player-${index}`,
          teamId: DEMO_TEAMS[isAlly ? 0 : 1],
          isAlly,
          agentId: agents[(index * 3) % agents.length].uuid.toLowerCase(),
          isAgentLocked: true,
          isNameHidden: index === DEMO_HIDDEN_PLAYER,
          accountLevel: demoAccountLevel(index),
        };
      }),
    };
  }

  async setQueueing(_partyId: string, shouldQueue: boolean): Promise<void> {
    this.isQueueing = shouldQueue;
  }

  async getMissions(): Promise<MissionProgress[]> {
    const weekly = (await fetchMissions())
      .filter((mission) => mission.type === WEEKLY_MISSION_TYPE)
      .sort((left, right) => right.activationDate.localeCompare(left.activationDate))
      .slice(0, WEEKLY_PROGRESS_SHARE.length);
    return weekly.map((mission, index) => {
      const progress = Math.round(mission.progressToComplete * WEEKLY_PROGRESS_SHARE[index]);
      return { missionId: mission.uuid, progress, isComplete: progress >= mission.progressToComplete };
    });
  }

  async syncMatches(onProgress: (progress: SyncProgress) => void): Promise<SyncReport> {
    for (let step = 1; step <= DEMO_SYNC_STEPS; step += 1) {
      await new Promise((resolve) => setTimeout(resolve, DEMO_SYNC_STEP_MS));
      onProgress({ done: step, total: DEMO_SYNC_STEPS });
    }
    return { newMatches: 0, failedMatches: 0, newRankUpdates: 0 };
  }

  async getMatches(limit: number): Promise<MatchRow[]> {
    const [maps, agents] = await Promise.all([fetchMaps(), fetchAgents()]);
    const competitiveMaps = maps.filter((map) => map.tacticalDescription);
    const history = buildRankedHistory(competitiveMaps.map((map) => map.mapUrl));
    return Array.from({ length: Math.min(limit, DEMO_TOTAL_MATCHES) }, (_, index) => {
      const queueId = demoQueue(index);
      const isSingleRound = DEMO_SINGLE_ROUND_QUEUES.has(queueId);
      const ranked = history[index % history.length];
      const kills = DEMO_KILLS[index % DEMO_KILLS.length];
      const roundsLost = DEMO_ROUNDS_LOST[index % DEMO_ROUNDS_LOST.length];
      const won = roundsLost < ROUNDS_TO_WIN;
      const roundsWon = won ? ROUNDS_TO_WIN : roundsLost - 3;
      const roundsPlayed = isSingleRound ? 1 : roundsWon + roundsLost;
      return {
        matchId: `demo-${index}`,
        puuid: this.puuid,
        teamId: DEMO_TEAMS[0],
        startedAt: ranked.startedAt - Math.floor(index / history.length) * MATCH_GAP_MS * history.length,
        lengthMs: (roundsWon + roundsLost) * 100_000,
        queueId,
        mapId: ranked.mapId,
        agentId: agents[index % DEMO_AGENT_POOL].uuid.toLowerCase(),
        competitiveTier: ranked.tierAfter,
        score: kills * 210 + roundsPlayed * 40,
        roundsPlayed,
        kills,
        deaths: DEMO_DEATHS[index % DEMO_DEATHS.length],
        assists: (index * 7) % 9,
        damage: kills * 150 + roundsPlayed * 20,
        headshots: kills + 6,
        bodyshots: kills * 3,
        legshots: index % 4,
        firstKills: index % 5,
        firstDeaths: (index + 2) % 4,
        won,
        roundsWon,
        roundsLost,
        rrEarned: queueId === "competitive" ? Math.abs(ranked.rankedRatingEarned) * (won ? 1 : -1) : null,
      };
    });
  }

  async getScoreboard(matchId: string): Promise<MatchRow[]> {
    const [matches, agents] = await Promise.all([this.getMatches(DEMO_TOTAL_MATCHES), fetchAgents()]);
    const match = matches.find((candidate) => candidate.matchId === matchId) ?? matches[0];
    return Array.from({ length: DEMO_LOBBY_SIZE }, (_, index) => {
      const isOwnTeam = index < DEMO_LOBBY_SIZE / 2;
      const kills = DEMO_KILLS[(index * 5) % DEMO_KILLS.length];
      return {
        ...match,
        puuid: index === 0 ? this.puuid : `demo-player-${index}`,
        teamId: DEMO_TEAMS[isOwnTeam ? 0 : 1],
        agentId: agents[(index * 3) % agents.length].uuid.toLowerCase(),
        competitiveTier: match.competitiveTier - (index % 3),
        kills,
        deaths: DEMO_DEATHS[index % DEMO_DEATHS.length],
        score: kills * 210 + match.roundsPlayed * 40,
        damage: kills * 150 + match.roundsPlayed * 20,
        won: isOwnTeam === match.won,
        rrEarned: index === 0 ? match.rrEarned : null,
      };
    }).sort((left, right) => left.teamId.localeCompare(right.teamId) || right.score - left.score);
  }

  async getNames(puuids: string[]): Promise<Map<string, PlayerName>> {
    return new Map(
      puuids.map((puuid) => {
        const lobbyIndex = demoLobbyIndex(puuid);
        const [gameName, tagLine = ""] = DEMO_LOBBY_NAMES[lobbyIndex % DEMO_LOBBY_NAMES.length].split("#");
        return [puuid, { gameName, tagLine }];
      }),
    );
  }

  async findPlayer(): Promise<string | null> {
    return DEMO_FOUND_PLAYER;
  }

  async syncPlayer(): Promise<SyncReport> {
    return { newMatches: 0, failedMatches: 0, newRankUpdates: 0 };
  }

  async getInsights(): Promise<Insights> {
    const progress = buildRankedHistory([""])
      .map((update) => ({
        startedAt: update.startedAt,
        tier: update.tierAfter,
        rr: update.rankedRatingAfter,
        rrEarned: update.rankedRatingEarned,
      }))
      .reverse();
    return { ...DEMO_INSIGHTS, progress };
  }

  async getRoundStats(): Promise<RoundStats> {
    const matches = await this.getMatches(DEMO_MAP_SAMPLE);
    const mapIds = [...new Set(matches.map((match) => match.mapId))];
    const maps = mapIds.map((mapId, index) => ({
      mapId,
      sides: [
        { key: "attack", rounds: DEMO_SIDE_ROUNDS, won: DEMO_SIDE_ROUNDS / 2 - DEMO_SIDE_SWING + index * 2 },
        { key: "defense", rounds: DEMO_SIDE_ROUNDS, won: DEMO_SIDE_ROUNDS / 2 + DEMO_SIDE_SWING - index * 3 },
      ],
    }));
    const matchKast = matches.map((match, index) => ({
      matchId: match.matchId,
      rounds: match.roundsPlayed,
      kastRounds: Math.round(match.roundsPlayed * (DEMO_TOP_KAST - (index % DEMO_KAST_LEVELS) * DEMO_KAST_STEP)),
    }));
    return { ...DEMO_ROUND_STATS, maps, matchKast };
  }

  async getMatchRounds(matchId: string): Promise<MatchRounds> {
    const players = await this.getScoreboard(matchId);
    const [match] = players;
    const total = match.roundsWon + match.roundsLost;
    const rounds = Array.from({ length: total }, (_, index): RoundFacts => {
      const won = (index * DEMO_ROUND_STRIDE) % total < match.roundsWon;
      const kills = (index * 7) % 4;
      return {
        number: index,
        side: index < DEMO_HALF ? "defense" : "attack",
        won,
        result: DEMO_ROUND_RESULTS[index % DEMO_ROUND_RESULTS.length],
        plantSite: index % 2 === 0 ? "A" : "B",
        kills,
        died: index % 2 === 1,
        traded: index % 4 === 1,
        kast: kills > 0 || index % 2 === 0,
        clutchOpponents: index % 9 === 4 ? 2 : null,
        opening: null,
        teamBuy: index === 0 || index === DEMO_HALF ? "pistol" : DEMO_ROUND_BUYS[index % DEMO_ROUND_BUYS.length],
        enemyBuy: index === 0 || index === DEMO_HALF ? "pistol" : DEMO_ROUND_BUYS[(index + 3) % DEMO_ROUND_BUYS.length],
        killItems: Array.from({ length: kills }, () => DEMO_VANDAL),
        teamEconomy: demoEconomy(index, 0),
        enemyEconomy: demoEconomy(index, DEMO_ENEMY_ECONOMY_SHIFT),
      };
    });
    const opponents = players.filter((player) => player.teamId !== match.teamId);
    return {
      rounds,
      players: players.map((player, index) => ({
        puuid: player.puuid,
        kast: DEMO_TOP_KAST - index * DEMO_KAST_STEP,
        accountLevel: demoAccountLevel(demoLobbyIndex(player.puuid)),
      })),
      duels: opponents.map((player, index) => ({ opponent: player.puuid, kills: 6 - index, deaths: 2 + (index % 3) })),
    };
  }

  async getRoundScore(): Promise<RoundScore> {
    return DEMO_ROUND_SCORE;
  }

  async getTeammates(): Promise<Teammate[]> {
    return DEMO_TEAMMATE_GAMES.map(([games, wins], index) => ({ puuid: `demo-player-${index + 1}`, games, wins }));
  }

  private async pickCards(count: number) {
    return pickEvery(await fetchPlayerCards(), CARD_PICK_STRIDE, count);
  }
}
