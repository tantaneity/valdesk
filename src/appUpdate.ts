import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { createContext, useEffect, useState } from "react";

import { useAsync, useRequiredContext } from "./hooks";

type InstallState = { kind: "idle" } | { kind: "downloading"; done: number; total: number } | { kind: "failed"; reason: string };

export interface AppUpdate {
  currentVersion: string | null;
  availableVersion: string | null;
  isChecking: boolean;
  checkError: string | null;
  install: InstallState;
  checkNow: () => void;
  startInstall: () => Promise<void>;
}

const CHECK_INTERVAL_MS = 15 * 60 * 1000;

export const AppUpdateContext = createContext<AppUpdate | null>(null);

export const useAppUpdate = () => useRequiredContext(AppUpdateContext, "AppUpdateContext");

async function installUpdate(update: Update, onProgress: (done: number, total: number) => void) {
  let done = 0;
  let total = 0;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") total = event.data.contentLength ?? 0;
    if (event.event === "Progress") done += event.data.chunkLength;
    onProgress(done, total);
  });
  await relaunch();
}

export function useUpdateChecker(): AppUpdate {
  const version = useAsync(async () => (isTauri() ? getVersion() : null), []);
  const update = useAsync(async () => (isTauri() ? check() : null), []);
  const [install, setInstall] = useState<InstallState>({ kind: "idle" });
  const isDownloading = install.kind === "downloading";
  const available = update.data;

  useEffect(() => {
    if (isDownloading) return;
    const timer = window.setInterval(update.reload, CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isDownloading, update.reload]);

  const startInstall = async () => {
    if (!available) return;
    setInstall({ kind: "downloading", done: 0, total: 0 });
    try {
      await installUpdate(available, (done, total) => setInstall({ kind: "downloading", done, total }));
    } catch (reason) {
      setInstall({ kind: "failed", reason: String(reason) });
    }
  };

  return {
    currentVersion: version.data,
    availableVersion: available?.version ?? null,
    isChecking: update.isLoading,
    checkError: update.error,
    install,
    checkNow: update.reload,
    startInstall,
  };
}
