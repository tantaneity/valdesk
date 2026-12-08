import { CONTENT_API } from "../constants";

export interface SkinLevel {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  streamedVideo: string | null;
}

export interface Chroma {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  fullRender: string | null;
  swatch: string | null;
}

export interface Skin {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  contentTierUuid: string | null;
  levels: SkinLevel[];
  chromas: Chroma[];
}

export interface Spray {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  fullTransparentIcon: string | null;
  animationGif: string | null;
}

export interface ContentTier {
  uuid: string;
  displayName: string;
  displayIcon: string;
  highlightColor: string;
  rank: number;
}

export interface BuddyLevel {
  uuid: string;
  displayIcon: string;
}

export interface Buddy {
  uuid: string;
  displayName: string;
  displayIcon: string;
  levels: BuddyLevel[];
}

export interface PlayerCard {
  uuid: string;
  displayName: string;
  smallArt: string;
  wideArt: string;
  largeArt: string;
}

export interface LevelBorder {
  uuid: string;
  startingLevel: number;
  levelNumberAppearance: string;
}

export interface PlayerTitle {
  uuid: string;
  displayName: string | null;
  titleText: string | null;
}

export interface CompetitiveTier {
  tier: number;
  tierName: string;
  color: string;
  smallIcon: string | null;
  largeIcon: string | null;
}

export interface GameQueue {
  queueId: string;
  dropdownText: string;
}

export interface GameMap {
  uuid: string;
  displayName: string;
  mapUrl: string;
  listViewIcon: string;
  splash: string;
  tacticalDescription: string | null;
}

export interface Mission {
  uuid: string;
  title: string | null;
  type: string;
  xpGrant: number;
  progressToComplete: number;
  activationDate: string;
}

export interface Agent {
  uuid: string;
  displayName: string;
  displayIconSmall: string;
  fullPortrait: string | null;
}

export interface Season {
  uuid: string;
  displayName: string;
  type: string | null;
  startTime: string;
  parentUuid: string | null;
}

export interface Currency {
  uuid: string;
  displayName: string;
  displayIcon: string;
}

export interface Weapon {
  uuid: string;
  displayName: string;
  displayIcon: string;
  category: string;
  defaultSkinUuid: string;
  skins: Skin[];
}

interface CompetitiveTierTable {
  tiers: CompetitiveTier[];
}

const contentCache = new Map<string, Promise<unknown>>();

async function requestContent<T>(path: string): Promise<T> {
  const response = await fetch(`${CONTENT_API}${path}`);
  if (!response.ok) {
    throw new Error(`valorant-api ${path}: ${response.status}`);
  }
  const payload: { data: T } = await response.json();
  return payload.data;
}

function fetchContent<T>(path: string): Promise<T> {
  const cached = contentCache.get(path);
  if (cached) {
    return cached as Promise<T>;
  }
  const pending = requestContent<T>(path);
  contentCache.set(path, pending);
  pending.catch(() => contentCache.delete(path));
  return pending;
}

function indexBy<T>(items: T[], key: (item: T) => string): Map<string, T> {
  return new Map(items.map((item) => [key(item), item]));
}

export const fetchSkinLevel = (uuid: string) => fetchContent<SkinLevel>(`/weapons/skinlevels/${uuid}`);
export const fetchPlayerCard = (uuid: string) => fetchContent<PlayerCard>(`/playercards/${uuid}`);
export const fetchPlayerTitle = (uuid: string) => fetchContent<PlayerTitle>(`/playertitles/${uuid}`);
export const fetchCurrencies = () => fetchContent<Currency[]>("/currencies");
export const fetchSkins = () => fetchContent<Skin[]>("/weapons/skins");
export const fetchPlayerCards = () => fetchContent<PlayerCard[]>("/playercards");
export const fetchMaps = () => fetchContent<GameMap[]>("/maps");
export const fetchMissions = () => fetchContent<Mission[]>("/missions");
export const fetchLevelBorders = () => fetchContent<LevelBorder[]>("/levelborders");
export const fetchSeasons = () => fetchContent<Season[]>("/seasons");
export const fetchWeapons = () => fetchContent<Weapon[]>("/weapons");
export const fetchContentTiers = () => fetchContent<ContentTier[]>("/contenttiers");
export const fetchBuddies = () => fetchContent<Buddy[]>("/buddies");
export const fetchQueueNames = () =>
  fetchContent<GameQueue[]>("/gamemodes/queues").then(
    (queues) => new Map(queues.map((queue) => [queue.queueId, queue.dropdownText])),
  );
export const fetchSprays = () => fetchContent<Spray[]>("/sprays");
export const fetchPlayerTitles = () => fetchContent<PlayerTitle[]>("/playertitles");
export const fetchAgents = () => fetchContent<Agent[]>("/agents?isPlayableCharacter=true");

export async function fetchCompetitiveTiers(): Promise<Map<number, CompetitiveTier>> {
  const tables = await fetchContent<CompetitiveTierTable[]>("/competitivetiers");
  const currentTable = tables[tables.length - 1];
  return new Map(currentTable.tiers.map((tier) => [tier.tier, tier]));
}

export async function fetchMapsByUrl(): Promise<Map<string, GameMap>> {
  return indexBy(await fetchMaps(), (map) => map.mapUrl);
}

export async function fetchMissionsById(): Promise<Map<string, Mission>> {
  return indexBy(await fetchMissions(), (mission) => mission.uuid);
}

export async function fetchAgentsById(): Promise<Map<string, Agent>> {
  return indexBy(await fetchAgents(), (agent) => agent.uuid.toLowerCase());
}

export async function fetchSeasonsById(): Promise<Map<string, Season>> {
  return indexBy(await fetchSeasons(), (season) => season.uuid);
}

export async function fetchCurrenciesById(): Promise<Map<string, Currency>> {
  return indexBy(await fetchCurrencies(), (currency) => currency.uuid);
}

export async function fetchWeaponsById(): Promise<Map<string, Weapon>> {
  return indexBy(await fetchWeapons(), (weapon) => weapon.uuid.toLowerCase());
}
