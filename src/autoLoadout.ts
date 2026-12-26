import { createContext, useContext, useEffect, useState } from "react";

import { isAutoEquipOn, isAutoPreset, presetToEquip, readPresets, withPreset } from "./riot/loadout";
import { rememberLoadout } from "./riot/loadoutHistory";
import type { RiotClient } from "./riot/types";

const IDLE_POLL_MS = 5000;
const AGENT_SELECT_POLL_MS = 2000;

export interface EquippedPreset {
  key: string;
  presetName: string;
}

export const EquippedPresetContext = createContext<EquippedPreset | null>(null);

export const useEquippedPreset = () => useContext(EquippedPresetContext);

export function useAutoLoadout(client: RiotClient | null): EquippedPreset | null {
  const [equipped, setEquipped] = useState<EquippedPreset | null>(null);

  useEffect(() => {
    setEquipped(null);
    if (!client || client.isDemo) return;
    let isCurrent = true;
    let timer = 0;
    let lastKey: string | null = null;

    const equipForLockedAgent = async (): Promise<number> => {
      if (!isAutoEquipOn(client.puuid) || !readPresets(client.puuid).some(isAutoPreset)) return IDLE_POLL_MS;
      const match = await client.getLiveMatch();
      if (match?.phase !== "pregame") return IDLE_POLL_MS;
      const me = match.players.find((player) => player.puuid === client.puuid);
      if (!me?.agentId || !me.isAgentLocked) return AGENT_SELECT_POLL_MS;
      const key = `${match.matchId}:${me.agentId}`;
      const preset = presetToEquip(readPresets(client.puuid), me.agentId);
      if (!preset || key === lastKey) return AGENT_SELECT_POLL_MS;
      const previous = await client.getLoadout();
      rememberLoadout(client.puuid, previous, false);
      const saved = await client.saveLoadout(withPreset(previous, preset.loadout));
      lastKey = key;
      rememberLoadout(client.puuid, saved, false);
      if (isCurrent) setEquipped({ key, presetName: preset.name });
      return AGENT_SELECT_POLL_MS;
    };

    const poll = async () => {
      let delay = IDLE_POLL_MS;
      try {
        delay = await equipForLockedAgent();
      } catch (reason) {
        console.error("agent loadout was not applied", reason);
      }
      if (isCurrent) timer = window.setTimeout(poll, delay);
    };
    poll();
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [client]);

  return equipped;
}
