import { createContext, useContext, useEffect, useState } from "react";

import type { RiotClient, SyncProgress, SyncReport } from "./riot/types";

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  isLoading: boolean;
  reload: () => void;
}

export function useAsync<T>(load: () => Promise<T>, dependencies: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    setIsLoading(true);
    load()
      .then((result) => {
        if (!isCurrent) return;
        setData(result);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!isCurrent) return;
        setData(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, [...dependencies, reloadCount]);

  return { data, error, isLoading, reload: () => setReloadCount((count) => count + 1) };
}

export const RiotClientContext = createContext<RiotClient | null>(null);

export function useRiotClient(): RiotClient {
  const client = useContext(RiotClientContext);
  if (!client) {
    throw new Error("useRiotClient must be used inside RiotClientContext");
  }
  return client;
}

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

  return { isSyncing, progress, report, error, dataVersion, startSync: () => setSyncRequest((count) => count + 1) };
}

export const SyncContext = createContext<SyncState | null>(null);

export function useSync(): SyncState {
  const sync = useContext(SyncContext);
  if (!sync) {
    throw new Error("useSync must be used inside SyncContext");
  }
  return sync;
}
