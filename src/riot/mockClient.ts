import { WEEKLY_MISSION_TYPE } from "../constants";
import { fetchMaps, fetchMissions, fetchPlayerCards, fetchSkins } from "./content";
import type {
  MissionProgress,
  Party,
  PartyMember,
  PlayerIdentity,
  RankedUpdate,
  RiotClient,
  Storefront,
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

  private async pickCards(count: number) {
    return pickEvery(await fetchPlayerCards(), CARD_PICK_STRIDE, count);
  }
}
