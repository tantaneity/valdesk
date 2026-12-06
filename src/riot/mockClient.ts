import { WEEKLY_MISSION_TYPE } from "../constants";
import { fetchAgents, fetchMaps, fetchSeasons, fetchMissions, fetchPlayerCards, fetchSkins } from "./content";
import type {
  Insights,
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
  Storefront,
  SyncProgress,
  SyncReport,
  Wallet,
} from "./types";

const DEMO_PUUID = "demo-player";
const DEMO_TITLE_ID = "e3647f4c-40ce-6a9b-3be7-3987cac91aeb";
const DAILY_PRICES = [1775, 1275, 2175, 875];
const NIGHT_MARKET_PRICES = [2175, 1775, 1275, 1775, 875, 1275];
const NIGHT_MARKET_DISCOUNTS = [34, 21, 45, 17, 29, 38];
const DAILY_OFFER_COUNT = DAILY_PRICES.length;
const SKIN_PICK_STRIDE = 37;
const CARD_PICK_STRIDE = 53;
const HOURS_UNTIL_RESET = 13.4;
const SECONDS_PER_HOUR = 3600;
const RR_DELTAS = [21, -14, 18, 24, -9, 16, -19, 22, 13, -11];
const ASCENDANT_2_TIER = 22;
const RR_PER_TIER = 100;
const STARTING_RR = 47;
const MATCH_GAP_MS = 5.5 * SECONDS_PER_HOUR * 1000;
const WEEKLY_PROGRESS_SHARE = [0.66, 0.4, 1];

const DEMO_MATCH_COUNT = 24;
const DEMO_AGENT_POOL = 4;
const DEMO_SYNC_STEP_MS = 120;
const DEMO_SYNC_STEPS = 6;
const ROUNDS_TO_WIN = 13;
const DEMO_KILLS = [22, 14, 19, 9, 25, 17, 12, 20, 16, 11, 23, 15];
const DEMO_DEATHS = [15, 17, 13, 18, 14, 16, 19, 12, 17, 15, 13, 18];
const DEMO_ROUNDS_LOST = [7, 13, 9, 13, 4, 11, 13, 10, 13, 8, 6, 13];

const DEMO_INSIGHTS: Insights = {
  rankedGames: 87,
  current: { tier: ASCENDANT_2_TIER, rr: STARTING_RR },
  mmr: {
    gamesUsed: 30,
    winRate: 0.57,
    averageGain: 21.4,
    averageLoss: 15.2,
    balance: 6.2,
    verdict: "above",
    expectedRrPerGame: 5.7,
    targets: [
      { tier: 23, rrNeeded: 53, reachProbability: 0.97, medianGames: 9, lowGames: 4, highGames: 19 },
      { tier: 24, rrNeeded: 153, reachProbability: 0.81, medianGames: 27, lowGames: 15, highGames: 52 },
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
const DEMO_TAG = "DEMO";
const DEMO_HIDDEN_PLAYER = 7;
const DEMO_TEAMS = ["Blue", "Red"] as const;
const ACT_SEASON_TYPE = "EAresSeasonType::Act";
const DEMO_SEASONS = [
  { games: 112, wins: 61, actRankTier: 22, finalTier: 21 },
  { games: 204, wins: 108, actRankTier: 21, finalTier: 21 },
  { games: 96, wins: 47, actRankTier: 19, finalTier: 18 },
  { games: 151, wins: 80, actRankTier: 20, finalTier: 19 },
];

const DEMO_PARTY_MATES = [
  { gameName: "Secret Agent", tagLine: "Riot", competitiveTier: 21, isReady: true, accountLevel: 212 },
  { gameName: "Kayo Main", tagLine: "EUW", competitiveTier: 23, isReady: false, accountLevel: 341 },
];

function pickEvery<T>(items: T[], stride: number, count: number): T[] {
  return Array.from({ length: count }, (_, index) => items[(index * stride) % items.length]);
}

function buildRankedHistory(mapUrls: string[]): RankedUpdate[] {
  let tier = ASCENDANT_2_TIER;
  let rankedRating = STARTING_RR;
  const now = Date.now();
  return RR_DELTAS.map((rankedRatingEarned, index) => {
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

export class MockRiotClient implements RiotClient {
  readonly isDemo = true;
  readonly puuid = DEMO_PUUID;
  private isQueueing = false;

  async getIdentity(): Promise<PlayerIdentity> {
    const [card] = await this.pickCards(1);
    return {
      puuid: DEMO_PUUID,
      gameName: "tantaneity",
      tagLine: "UA1",
      accountLevel: 287,
      playerCardId: card.uuid,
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

  async getRankedHistory(): Promise<RankedUpdate[]> {
    const competitiveMaps = (await fetchMaps()).filter((map) => map.tacticalDescription);
    return buildRankedHistory(competitiveMaps.map((map) => map.mapUrl));
  }

  async getSeasons(): Promise<SeasonResult[]> {
    const startedActs = (await fetchSeasons())
      .filter((season) => season.type === ACT_SEASON_TYPE && Date.parse(season.startTime) < Date.now())
      .slice(-DEMO_SEASONS.length);
    return startedActs.map((act, index) => ({ seasonId: act.uuid, ...DEMO_SEASONS[index] }));
  }

  async getParty(): Promise<Party> {
    const [identity, cards] = await Promise.all([this.getIdentity(), this.pickCards(DEMO_PARTY_MATES.length + 1)]);
    const self: PartyMember = {
      puuid: identity.puuid,
      gameName: identity.gameName,
      tagLine: identity.tagLine,
      playerCardId: identity.playerCardId,
      accountLevel: identity.accountLevel,
      competitiveTier: ASCENDANT_2_TIER,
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
      phase: "ingame",
      mapId: map.mapUrl,
      players: Array.from({ length: DEMO_LOBBY_SIZE }, (_, index) => {
        const isAlly = index < DEMO_LOBBY_SIZE / 2;
        return {
          puuid: index === 0 ? DEMO_PUUID : `demo-player-${index}`,
          teamId: DEMO_TEAMS[isAlly ? 0 : 1],
          isAlly,
          agentId: agents[(index * 3) % agents.length].uuid.toLowerCase(),
          isAgentLocked: true,
          isNameHidden: index === DEMO_HIDDEN_PLAYER,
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
    return Array.from({ length: Math.min(limit, DEMO_MATCH_COUNT) }, (_, index) => {
      const ranked = history[index % history.length];
      const kills = DEMO_KILLS[index % DEMO_KILLS.length];
      const roundsLost = DEMO_ROUNDS_LOST[index % DEMO_ROUNDS_LOST.length];
      const won = roundsLost < ROUNDS_TO_WIN;
      const roundsWon = won ? ROUNDS_TO_WIN : roundsLost - 3;
      const roundsPlayed = roundsWon + roundsLost;
      return {
        matchId: `demo-${index}`,
        puuid: DEMO_PUUID,
        teamId: DEMO_TEAMS[0],
        startedAt: ranked.startedAt - Math.floor(index / history.length) * MATCH_GAP_MS * history.length,
        lengthMs: roundsPlayed * 100_000,
        queueId: "competitive",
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
        rrEarned: won ? Math.abs(ranked.rankedRatingEarned) : -Math.abs(ranked.rankedRatingEarned),
      };
    });
  }

  async getScoreboard(matchId: string): Promise<MatchRow[]> {
    const [matches, agents] = await Promise.all([this.getMatches(DEMO_MATCH_COUNT), fetchAgents()]);
    const match = matches.find((candidate) => candidate.matchId === matchId) ?? matches[0];
    return Array.from({ length: DEMO_LOBBY_SIZE }, (_, index) => {
      const isOwnTeam = index < DEMO_LOBBY_SIZE / 2;
      const kills = DEMO_KILLS[(index * 5) % DEMO_KILLS.length];
      return {
        ...match,
        puuid: index === 0 ? DEMO_PUUID : `demo-player-${index}`,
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
      puuids.map((puuid, index) => [puuid, { gameName: `Demo Player ${index + 1}`, tagLine: DEMO_TAG }]),
    );
  }

  async syncPlayer(): Promise<SyncReport> {
    return { newMatches: 0, failedMatches: 0, newRankUpdates: 0 };
  }

  async getInsights(): Promise<Insights> {
    return DEMO_INSIGHTS;
  }

  private async pickCards(count: number) {
    return pickEvery(await fetchPlayerCards(), CARD_PICK_STRIDE, count);
  }
}
