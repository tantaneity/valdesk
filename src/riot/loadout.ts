import type { Buddy, Chroma, Skin, SkinLevel, Weapon } from "./content";
import { readStoredList, writeStoredList } from "./storage";
import type { BuddyInstance, GunLoadout, Inventory, Loadout } from "./types";

const PRESETS_KEY_PREFIX = "valdesk.loadoutPresets.";
const AUTO_EQUIP_OFF_KEY_PREFIX = "valdesk.autoEquipOff.";

export interface LoadoutPreset {
  id: string;
  name: string;
  savedAt: number;
  loadout: Loadout;
  agentIds?: string[];
  isForAllAgents?: boolean;
}

export function isAutoEquipOn(puuid: string): boolean {
  return localStorage.getItem(AUTO_EQUIP_OFF_KEY_PREFIX + puuid) === null;
}

export function setAutoEquip(puuid: string, isOn: boolean): void {
  if (isOn) localStorage.removeItem(AUTO_EQUIP_OFF_KEY_PREFIX + puuid);
  else localStorage.setItem(AUTO_EQUIP_OFF_KEY_PREFIX + puuid, "1");
}

export function isAutoPreset(preset: LoadoutPreset): boolean {
  return Boolean(preset.isForAllAgents || preset.agentIds?.length);
}

export function presetForAgent(presets: LoadoutPreset[], agentId: string): LoadoutPreset | undefined {
  return presets.find((preset) => preset.agentIds?.includes(agentId));
}

export function presetToEquip(presets: LoadoutPreset[], agentId: string): LoadoutPreset | undefined {
  return presetForAgent(presets, agentId) ?? presets.find((preset) => preset.isForAllAgents);
}

export function savePreset(presets: LoadoutPreset[], saved: LoadoutPreset): LoadoutPreset[] {
  const updated = presets.map((preset) =>
    preset.id === saved.id
      ? saved
      : {
          ...preset,
          agentIds: preset.agentIds?.filter((agentId) => !saved.agentIds?.includes(agentId)),
          isForAllAgents: preset.isForAllAgents && !saved.isForAllAgents,
        },
  );
  return presets.some((preset) => preset.id === saved.id) ? updated : [saved, ...updated];
}

export function isDefaultSkin(weapon: Weapon, skin: Skin): boolean {
  return skin.uuid === weapon.defaultSkinUuid;
}

export function ownedLevels(weapon: Weapon, skin: Skin, inventory: Inventory): SkinLevel[] {
  if (isDefaultSkin(weapon, skin)) return skin.levels.slice(0, 1);
  const owned = new Set(inventory.skinLevels);
  return skin.levels.filter((level) => owned.has(level.uuid));
}

export function ownedSkins(weapon: Weapon, inventory: Inventory): Skin[] {
  return weapon.skins
    .filter((skin) => ownedLevels(weapon, skin, inventory).length > 0)
    .sort(
      (left, right) =>
        Number(isDefaultSkin(weapon, right)) - Number(isDefaultSkin(weapon, left)) ||
        left.displayName.localeCompare(right.displayName),
    );
}

export function ownedChromas(skin: Skin, inventory: Inventory): Chroma[] {
  const owned = new Set(inventory.chromas);
  return skin.chromas.filter((chroma, index) => index === 0 || owned.has(chroma.uuid));
}

export function equipSkin(gun: GunLoadout, weapon: Weapon, skin: Skin, inventory: Inventory): GunLoadout {
  const levels = ownedLevels(weapon, skin, inventory);
  return {
    ...gun,
    skinId: skin.uuid,
    skinLevelId: levels[levels.length - 1].uuid,
    chromaId: skin.chromas[0].uuid,
  };
}

export function replaceGun(loadout: Loadout, gun: GunLoadout): Loadout {
  return { ...loadout, guns: loadout.guns.map((current) => (current.weaponId === gun.weaponId ? gun : current)) };
}

export function freeBuddyInstance(
  levelId: string,
  weaponId: string,
  loadout: Loadout,
  inventory: Inventory,
): BuddyInstance | undefined {
  const usedElsewhere = new Set(
    loadout.guns.filter((gun) => gun.weaponId !== weaponId && gun.buddy).map((gun) => gun.buddy?.instanceId),
  );
  return inventory.buddies.find((instance) => instance.levelId === levelId && !usedElsewhere.has(instance.instanceId));
}

export function buddyByLevel(buddies: Buddy[]): Map<string, Buddy> {
  return new Map(buddies.flatMap((buddy) => buddy.levels.map((level) => [level.uuid, buddy] as const)));
}

function presetsKey(puuid: string): string {
  return `${PRESETS_KEY_PREFIX}${puuid}`;
}

export function readPresets(puuid: string): LoadoutPreset[] {
  return readStoredList<LoadoutPreset>(presetsKey(puuid), "loadout presets");
}

export function writePresets(puuid: string, presets: LoadoutPreset[]): void {
  writeStoredList(presetsKey(puuid), presets);
}

const FAVORITES_KEY_PREFIX = "valdesk.favoriteSkins.";

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function randomizeGuns(loadout: Loadout, weapons: Map<string, Weapon>, inventory: Inventory, favorites: Set<string>): Loadout {
  const guns = loadout.guns.map((gun) => {
    const weapon = weapons.get(gun.weaponId);
    if (!weapon) return gun;
    const owned = ownedSkins(weapon, inventory);
    const favored = owned.filter((skin) => favorites.has(skin.uuid));
    const skin = pickRandom(favored.length > 0 ? favored : owned);
    const equipped = equipSkin(gun, weapon, skin, inventory);
    return { ...equipped, chromaId: pickRandom(ownedChromas(skin, inventory)).uuid };
  });
  return { ...loadout, guns };
}

export function withPreset(current: Loadout, preset: Partial<Loadout>): Loadout {
  return { ...current, ...preset, expressions: preset.expressions ?? current.expressions };
}

function favoritesKey(puuid: string): string {
  return `${FAVORITES_KEY_PREFIX}${puuid}`;
}

export function readFavorites(puuid: string): Set<string> {
  return new Set(readStoredList<string>(favoritesKey(puuid), "favorite skins"));
}

export function writeFavorites(puuid: string, favorites: Set<string>): void {
  writeStoredList(favoritesKey(puuid), [...favorites]);
}
