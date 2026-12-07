export interface PlayerIdentity {
  puuid: string;
  gameName: string;
  tagLine: string;
  accountLevel: number;
  playerCardId: string;
  playerTitleId: string;
  levelBorderId: string | null;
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

export interface PlayerName {
  gameName: string;
  tagLine: string;
}

export interface LivePlayer {
  puuid: string;
  teamId: string;
  isAlly: boolean;
  agentId: string | null;
  isAgentLocked: boolean;
  isNameHidden: boolean;
}

export interface LiveMatch {
  matchId: string;
  phase: "pregame" | "ingame";
  mapId: string;
  players: LivePlayer[];
}

export interface SeasonResult {
  seasonId: string;
  games: number;
  wins: number;
  actRankTier: number;
  finalTier: number;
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

export interface MatchRow {
  matchId: string;
  puuid: string;
  teamId: string;
  startedAt: number;
  lengthMs: number;
  queueId: string;
  mapId: string;
  agentId: string;
  competitiveTier: number;
  score: number;
  roundsPlayed: number;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  headshots: number;
  bodyshots: number;
  legshots: number;
  firstKills: number;
  firstDeaths: number;
  won: boolean;
  roundsWon: number;
  roundsLost: number;
  rrEarned: number | null;
}

export interface SyncProgress {
  done: number;
  total: number;
}

export interface SyncReport {
  newMatches: number;
  failedMatches: number;
  newRankUpdates: number;
}

export interface RankTarget {
  tier: number;
  rrNeeded: number;
  reachProbability: number;
  medianGames: number | null;
  lowGames: number | null;
  highGames: number | null;
}

export interface MmrEstimate {
  gamesUsed: number;
  winRate: number;
  averageGain: number;
  averageLoss: number;
  balance: number;
  verdict: "above" | "near" | "below";
  expectedRrPerGame: number;
  targets: RankTarget[];
}

export interface WinRateBucket {
  label: string;
  games: number;
  wins: number;
  smoothedWinRate: number;
}

export interface TiltReport {
  baseWinRate: number;
  byLossStreak: WinRateBucket[];
  bySessionGame: WinRateBucket[];
  nextGame: {
    lossStreak: number;
    sessionGame: number;
    winProbability: number;
    shouldTakeBreak: boolean;
  };
}

export interface RankPoint {
  startedAt: number;
  tier: number;
  rr: number;
  rrEarned: number;
}

export interface Insights {
  rankedGames: number;
  current: { tier: number; rr: number } | null;
  progress: RankPoint[];
  mmr: MmrEstimate | null;
  tilt: TiltReport | null;
}

export interface RiotClient {
  readonly isDemo: boolean;
  readonly puuid: string;
  getIdentity(puuid?: string): Promise<PlayerIdentity>;
  getWallet(): Promise<Wallet>;
  getStorefront(): Promise<Storefront>;
  getRankedHistory(puuid?: string): Promise<RankedUpdate[]>;
  getSeasons(puuid?: string): Promise<SeasonResult[]>;
  getParty(): Promise<Party>;
  getLiveMatch(): Promise<LiveMatch | null>;
  setQueueing(partyId: string, shouldQueue: boolean): Promise<void>;
  getMissions(): Promise<MissionProgress[]>;
  syncMatches(onProgress: (progress: SyncProgress) => void): Promise<SyncReport>;
  getMatches(limit: number, puuid?: string): Promise<MatchRow[]>;
  getScoreboard(matchId: string): Promise<MatchRow[]>;
  getNames(puuids: string[]): Promise<Map<string, PlayerName>>;
  syncPlayer(puuid: string, matchCount: number): Promise<SyncReport>;
  getInsights(): Promise<Insights>;
  getRoundStats(puuid?: string): Promise<RoundStats>;
  getMatchRounds(matchId: string, puuid: string): Promise<MatchRounds>;
  getTeammates(puuid?: string): Promise<Teammate[]>;
  getCoachReport(): Promise<CoachReport | null>;
  getRoundScore(): Promise<RoundScore | null>;
  findPlayer(gameName: string, tagLine: string): Promise<string | null>;
  getLoadout(): Promise<Loadout>;
  saveLoadout(loadout: Loadout): Promise<Loadout>;
  getInventory(): Promise<Inventory>;
}

export interface EquippedBuddy {
  buddyId: string;
  levelId: string;
  instanceId: string;
}

export interface GunLoadout {
  weaponId: string;
  skinId: string;
  skinLevelId: string;
  chromaId: string;
  buddy: EquippedBuddy | null;
}

export interface Expression {
  typeId: string;
  assetId: string;
}

export interface Loadout {
  guns: GunLoadout[];
  cardId: string;
  titleId: string;
  expressions: Expression[];
}

export interface BuddyInstance {
  levelId: string;
  instanceId: string;
}

export interface Inventory {
  skinLevels: string[];
  chromas: string[];
  buddies: BuddyInstance[];
  cards: string[];
  titles: string[];
  sprays: string[];
}

export type Side = "attack" | "defense";
export type Buy = "pistol" | "eco" | "half" | "full";
export type Opening = "myKill" | "myDeath" | "teamKill" | "teamDeath";

export interface TeamEconomy {
  loadout: number;
  bank: number;
}

export interface RoundFacts {
  number: number;
  side: Side | null;
  won: boolean;
  result: string;
  plantSite: string;
  kills: number;
  died: boolean;
  traded: boolean;
  kast: boolean;
  clutchOpponents: number | null;
  opening: Opening | null;
  teamBuy: Buy;
  enemyBuy: Buy;
  teamEconomy: TeamEconomy;
  enemyEconomy: TeamEconomy;
  killItems: string[];
}

export interface Tally {
  key: string;
  rounds: number;
  won: number;
}

export interface ItemKills {
  item: string;
  kills: number;
}

export interface RoundStats {
  matches: number;
  rounds: number;
  kastRounds: number;
  deaths: number;
  tradedDeaths: number;
  sides: Tally[];
  openings: Tally[];
  economy: Tally[];
  clutches: Tally[];
  multikills: Tally[];
  weapons: ItemKills[];
  maps: MapSides[];
}

export interface MapSides {
  mapId: string;
  sides: Tally[];
}

export interface Duel {
  opponent: string;
  kills: number;
  deaths: number;
}

export interface MatchRounds {
  rounds: RoundFacts[];
  kast: { puuid: string; kast: number }[];
  duels: Duel[];
}

export type CoachSide = "attack" | "defense";
export type BuyLevel = "eco" | "half" | "full";
export type CoachAction = "kill" | "death" | "firstKill" | "firstDeath" | "plant" | "defuse";

export interface ModelQuality {
  matches: number;
  rounds: number;
  trainingSamples: number;
  testSamples: number;
  modelLogLoss: number;
  baselineLogLoss: number;
  modelAccuracy: number;
  baselineAccuracy: number;
}

export interface ImpactSlice<K> {
  key: K;
  rounds: number;
  perRound: number;
}

export interface CostlyMoment {
  matchId: string;
  mapId: string;
  round: number;
  timeMs: number;
  side: CoachSide;
  alliesAlive: number;
  enemiesAlive: number;
  wasFirst: boolean;
  cost: number;
}

export interface Impact {
  rounds: number;
  perRound: number;
  lobbyPerRound: number;
  sides: ImpactSlice<CoachSide>[];
  maps: ImpactSlice<string>[];
  actions: { kind: CoachAction; count: number; average: number }[];
  costlyMoments: CostlyMoment[];
}

export interface BuyAdvice {
  side: CoachSide;
  enemyBuy: BuyLevel;
  options: { buy: BuyLevel; winProbability: number }[];
  saveThenBuy: number;
  forceNow: number;
}

export interface CoachReport {
  quality: ModelQuality;
  impact: Impact | null;
  buys: BuyAdvice[];
}

export interface RoundScore {
  ally: number;
  enemy: number;
}

export interface Teammate {
  puuid: string;
  games: number;
  wins: number;
}
