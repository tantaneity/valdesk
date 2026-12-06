import { createContext, useContext, useEffect, useState } from "react";

import type { RiotClient } from "./riot/types";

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
