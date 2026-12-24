import { readStoredList, writeStoredList } from "./storage";
import type { Loadout } from "./types";

const HISTORY_KEY_PREFIX = "valdesk.loadoutHistory.";
const HISTORY_LIMIT = 30;
const EDIT_SESSION_MS = 10 * 60 * 1000;

export interface EquippedLoadout {
  id: string;
  equippedAt: number;
  isEdit: boolean;
  loadout: Loadout;
}

function fingerprint({ guns, cardId, titleId, expressions }: Loadout): string {
  const orderedGuns = [...guns]
    .sort((left, right) => left.weaponId.localeCompare(right.weaponId))
    .map((gun) => [gun.weaponId, gun.skinId, gun.skinLevelId, gun.chromaId, gun.buddy?.levelId ?? null]);
  return JSON.stringify([orderedGuns, cardId, titleId, expressions.map((expression) => [expression.typeId, expression.assetId])]);
}

export function rememberLoadout(puuid: string, loadout: Loadout, isEdit: boolean): EquippedLoadout[] {
  const key = `${HISTORY_KEY_PREFIX}${puuid}`;
  const history = readStoredList<EquippedLoadout>(key, "loadout history");
  const [latest] = history;
  const equipped = fingerprint(loadout);
  if (latest && fingerprint(latest.loadout) === equipped) return history;
  const equippedAt = Date.now();
  const isSameEdit = Boolean(isEdit && latest?.isEdit && equippedAt - latest.equippedAt < EDIT_SESSION_MS);
  const earlier = (isSameEdit ? history.slice(1) : history).filter((entry) => fingerprint(entry.loadout) !== equipped);
  const next = [{ id: crypto.randomUUID(), equippedAt, isEdit, loadout }, ...earlier].slice(0, HISTORY_LIMIT);
  writeStoredList(key, next);
  return next;
}
