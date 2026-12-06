export interface PlayerIdentity {
  puuid: string;
  gameName: string;
  tagLine: string;
  accountLevel: number;
  playerCardId: string;
  playerTitleId: string;
}

export interface Wallet {
  valorantPoints: number;
  radianite: number;
  kingdomCredits: number;
}

export interface StoreOffer {
  itemId: string;
  cost: number;
  discountedCost: number | null;
  discountPercent: number | null;
}

export interface Storefront {
  daily: StoreOffer[];
  dailyResetsInSeconds: number;
  nightMarket: StoreOffer[];
}

export interface RankedUpdate {
  matchId: string;
  mapId: string;
  startedAt: number;
  tierAfter: number;
  rankedRatingAfter: number;
  rankedRatingEarned: number;
}

export interface PartyMember {
  puuid: string;
  gameName: string;
  tagLine: string;
  playerCardId: string;
  accountLevel: number;
  competitiveTier: number;
  isOwner: boolean;
  isReady: boolean;
}

export interface Party {
  id: string;
  queueId: string;
  isQueueing: boolean;
  members: PartyMember[];
}

export interface MissionProgress {
  missionId: string;
  progress: number;
  isComplete: boolean;
}

export interface RiotClient {
  readonly isDemo: boolean;
  getIdentity(): Promise<PlayerIdentity>;
  getWallet(): Promise<Wallet>;
  getStorefront(): Promise<Storefront>;
  getRankedHistory(): Promise<RankedUpdate[]>;
  getParty(): Promise<Party>;
  setQueueing(partyId: string, shouldQueue: boolean): Promise<void>;
  getMissions(): Promise<MissionProgress[]>;
}
