import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Context } from "react";

import type { RiotClient, SyncProgress, SyncReport } from "./riot/types";

const MATCH_END_POLL_MS = 15_000;
const SYNC_DELAYS_AFTER_MATCH_MS = [10_000, 45_000, 120_000];

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  isLoading: boolean;
  hasResult: boolean;
  reload: () => void;
}

export function useAsync<T>(load: () => Promise<T>, dependencies: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasResult, setHasResult] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    setIsLoading(true);
    load()
      .then((result) => {
        if (!isCurrent) return;
        setData(result);
        setHasResult(true);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!isCurrent) return;
        setData(null);
        setHasResult(false);
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, [...dependencies, reloadCount]);

  const reload = useCallback(() => setReloadCount((count) => count + 1), []);
  return { data, error, isLoading, hasResult, reload };
}

export function useRequiredContext<T>(context: Context<T | null>, name: string): T {
  const value = useContext(context);
  if (!value) {
    throw new Error(`${name} must be provided above this component`);
  }
  return value;
}

export const RiotClientContext = createContext<RiotClient | null>(null);

export const useRiotClient = () => useRequiredContext(RiotClientContext, "RiotClientContext");

export interface SyncState {
  isSyncing: boolean;
  progress: SyncProgress | null;
  report: SyncReport | null;
  error: string | null;
  dataVersion: number;
  startSync: () => void;
}

export function useMatchSync(client: RiotClient | null): SyncState {
  const [isSyncing, setIsSyncing] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [report, setReport] = useState<SyncReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [syncRequest, setSyncRequest] = useState(0);

  useEffect(() => {
    if (!client) return;
    let isCurrent = true;
    setIsSyncing(true);
    setReport(null);
    setProgress(null);
    setError(null);
    client
      .syncMatches((next) => {
        if (isCurrent) setProgress(next);
      })
      .then((result) => {
        if (!isCurrent) return;
        setReport(result);
        setDataVersion((version) => version + 1);
      })
      .catch((reason: unknown) => {
        if (isCurrent) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!isCurrent) return;
        setIsSyncing(false);
        setProgress(null);
      });
    return () => {
      isCurrent = false;
    };
  }, [client, syncRequest]);

  const startSync = useCallback(() => setSyncRequest((count) => count + 1), []);
  useMatchEnd(client, startSync);
  return { isSyncing, progress, report, error, dataVersion, startSync };
}

function useMatchEnd(client: RiotClient | null, startSync: () => void) {
  useEffect(() => {
    if (!client) return;
    let isCurrent = true;
    let wasInGame = false;
    let pollTimer = 0;
    let syncTimers: number[] = [];

    const poll = async () => {
      try {
        const match = await client.getLiveMatch();
        if (!isCurrent) return;
        const isInGame = match?.phase === "ingame";
        if (wasInGame && !isInGame) {
          syncTimers.forEach(window.clearTimeout);
          syncTimers = SYNC_DELAYS_AFTER_MATCH_MS.map((delay) => window.setTimeout(startSync, delay));
        }
        wasInGame = isInGame;
      } catch (reason) {
        console.error("match end check failed", reason);
      }
      if (isCurrent) pollTimer = window.setTimeout(poll, MATCH_END_POLL_MS);
    };
    poll();
    return () => {
      isCurrent = false;
      window.clearTimeout(pollTimer);
      syncTimers.forEach(window.clearTimeout);
    };
  }, [client, startSync]);
}

export function describeSync({ isSyncing, progress, error, report }: SyncState): string {
  if (isSyncing) return progress ? `Syncing matches ${progress.done} / ${progress.total}` : "Checking match history";
  if (error) return `Sync failed: ${error}`;
  return report && report.newMatches > 0 ? `Saved ${report.newMatches} new matches` : "Matches up to date";
}

export const SyncContext = createContext<SyncState | null>(null);

export const useSync = () => useRequiredContext(SyncContext, "SyncContext");

export type Detail = { kind: "match"; matchId: string; focusPuuid: string } | { kind: "player"; puuid: string };

export interface Navigator {
  open: (detail: Detail) => void;
  back: () => void;
}

export const NavigatorContext = createContext<Navigator | null>(null);

export const useNavigator = () => useRequiredContext(NavigatorContext, "NavigatorContext");
