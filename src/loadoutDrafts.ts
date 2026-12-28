import { createContext, useEffect, useState } from "react";

import { useRequiredContext } from "./hooks";
import { fetchWeapons } from "./riot/content";
import type { LoadoutDraft, RiotClient } from "./riot/types";
import { describeWardrobe } from "./riot/wardrobe";

const DRAFT_POLL_MS = 5000;

export interface LoadoutDrafts {
  drafts: LoadoutDraft[];
  removeDraft: (id: string) => Promise<void>;
}

export const LoadoutDraftsContext = createContext<LoadoutDrafts | null>(null);

export const useLoadoutDrafts = () => useRequiredContext(LoadoutDraftsContext, "LoadoutDraftsContext");

async function shareWardrobe(client: RiotClient) {
  const [weapons, inventory] = await Promise.all([fetchWeapons(), client.getInventory()]);
  await client.shareWardrobe(describeWardrobe(weapons, inventory));
}

export function useDraftWatcher(client: RiotClient | null): LoadoutDrafts {
  const [drafts, setDrafts] = useState<LoadoutDraft[]>([]);

  useEffect(() => {
    setDrafts([]);
    if (!client) return;
    let isCurrent = true;
    const refresh = async () => {
      try {
        const next = await client.getLoadoutDrafts();
        if (isCurrent) setDrafts((shown) => (JSON.stringify(shown) === JSON.stringify(next) ? shown : next));
      } catch (reason) {
        console.error("loadout drafts were not read", reason);
      }
    };
    shareWardrobe(client).catch((reason: unknown) => console.error("owned skins were not saved for Claude", reason));
    refresh();
    const timer = window.setInterval(refresh, DRAFT_POLL_MS);
    return () => {
      isCurrent = false;
      window.clearInterval(timer);
    };
  }, [client]);

  const removeDraft = async (id: string) => {
    if (!client) return;
    await client.removeLoadoutDraft(id);
    setDrafts((shown) => shown.filter((draft) => draft.id !== id));
  };
  return { drafts, removeDraft };
}
