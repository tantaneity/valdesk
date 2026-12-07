import type { Buddy, Chroma, Skin, SkinLevel, Weapon } from "./content";
import type { BuddyInstance, GunLoadout, Inventory, Loadout } from "./types";

const PRESETS_KEY_PREFIX = "valdesk.loadoutPresets.";

export interface LoadoutPreset {
  id: string;
  name: string;
  savedAt: number;
  loadout: Loadout;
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
  const stored = localStorage.getItem(presetsKey(puuid));
  if (!stored) return [];
  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed)) throw new Error("Saved loadout presets are unreadable");
  return parsed as LoadoutPreset[];
}

export function writePresets(puuid: string, presets: LoadoutPreset[]): void {
  localStorage.setItem(presetsKey(puuid), JSON.stringify(presets));
}
