import { isTauri } from "@tauri-apps/api/core";

import {
  addLiveAccount,
  connectLiveClient,
  listLiveAccounts,
  removeLiveAccount,
  switchLiveAccount,
} from "./riot/liveClient";
import type { LiveConnection } from "./riot/liveClient";
import { DEMO_ACCOUNTS, MockRiotClient } from "./riot/mockClient";
import type { RiotClient, SavedAccount } from "./riot/types";

export interface Connection {
  client: RiotClient;
  isWebLogin: boolean;
  demoReason: string | null;
}

const BROWSER_PREVIEW_REASON = "Browser preview";
const SIGNED_OUT_REASON = "Signed out";

function demoConnection(reason: string, account?: SavedAccount): Connection {
  return { client: new MockRiotClient(account), isWebLogin: false, demoReason: reason };
}

const liveConnection = (connection: LiveConnection): Connection => ({ ...connection, demoReason: null });

export async function connect(): Promise<Connection> {
  if (!isTauri()) return demoConnection(BROWSER_PREVIEW_REASON);
  try {
    return liveConnection(await connectLiveClient());
  } catch (reason) {
    return demoConnection(String(reason));
  }
}

export async function listAccounts(): Promise<SavedAccount[]> {
  return isTauri() ? listLiveAccounts() : DEMO_ACCOUNTS;
}

export async function switchAccount(account: SavedAccount): Promise<Connection> {
  return isTauri()
    ? liveConnection(await switchLiveAccount(account.puuid))
    : demoConnection(BROWSER_PREVIEW_REASON, account);
}

export async function addAccount(): Promise<Connection> {
  return liveConnection(await addLiveAccount());
}

export async function signOut(puuid: string): Promise<Connection> {
  await removeLiveAccount(puuid);
  const [next] = await listLiveAccounts();
  if (!next) return demoConnection(SIGNED_OUT_REASON);
  try {
    return await switchAccount(next);
  } catch (reason) {
    return demoConnection(String(reason));
  }
}
