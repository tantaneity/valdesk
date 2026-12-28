import type { Weapon } from "./content";
import { equipSkin, ownedChromas, ownedSkins } from "./loadout";
import type { LoadoutPreset } from "./loadout";
import type { Inventory, Loadout, LoadoutDraft, Wardrobe } from "./types";

const VARIANT_IN_BRACKETS = /\(([^()]+)\)\s*$/;
const FIRST_VARIANT = "Default";

export function describeWardrobe(weapons: Weapon[], inventory: Inventory): Wardrobe {
  return {
    weapons: weapons.map((weapon) => ({
      weaponId: weapon.uuid,
      name: weapon.displayName,
      skins: ownedSkins(weapon, inventory).map((skin) => ({
        skinId: skin.uuid,
        name: skin.displayName,
        variants: ownedChromas(skin, inventory).map((chroma) => ({
          chromaId: chroma.uuid,
          name: chroma.uuid === skin.chromas[0].uuid ? FIRST_VARIANT : VARIANT_IN_BRACKETS.exec(chroma.displayName)?.[1] ?? chroma.displayName,
        })),
      })),
    })),
  };
}

export function draftToPreset(draft: LoadoutDraft, current: Loadout, weapons: Map<string, Weapon>, inventory: Inventory): LoadoutPreset {
  const picks = new Map(draft.guns.map((gun) => [gun.weaponId, gun]));
  const guns = current.guns.map((gun) => {
    const pick = picks.get(gun.weaponId);
    const weapon = weapons.get(gun.weaponId);
    const skin = weapon && ownedSkins(weapon, inventory).find((owned) => owned.uuid === pick?.skinId);
    if (!pick || !weapon || !skin) return gun;
    const equipped = equipSkin(gun, weapon, skin, inventory);
    const isVariantOwned = ownedChromas(skin, inventory).some((chroma) => chroma.uuid === pick.chromaId);
    return isVariantOwned ? { ...equipped, chromaId: pick.chromaId } : equipped;
  });
  return {
    id: draft.id,
    name: draft.name,
    savedAt: draft.createdAt,
    loadout: { ...current, guns },
    agentIds: draft.agentIds,
    isForAllAgents: draft.isForAllAgents,
  };
}
