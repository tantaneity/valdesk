import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";

import { useAsync } from "../hooks";

type InstallState = { kind: "idle" } | { kind: "downloading"; done: number; total: number } | { kind: "failed"; reason: string };

const PERCENT = 100;
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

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

export function UpdateNotice() {
  const update = useAsync(async () => (isTauri() ? check() : null), []);
  const [install, setInstall] = useState<InstallState>({ kind: "idle" });
  const isDownloading = install.kind === "downloading";

  useEffect(() => {
    if (isDownloading) return;
    const timer = window.setInterval(update.reload, CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isDownloading, update.reload]);

  if (!update.data) return null;
  const available = update.data;

  const start = async () => {
    setInstall({ kind: "downloading", done: 0, total: 0 });
    try {
      await installUpdate(available, (done, total) => setInstall({ kind: "downloading", done, total }));
    } catch (reason) {
      setInstall({ kind: "failed", reason: String(reason) });
    }
  };

  if (install.kind === "downloading") {
    const percent = install.total > 0 ? Math.round((install.done / install.total) * PERCENT) : 0;
    return <span className="update-notice">Updating to {available.version} · {percent}%</span>;
  }

  return (
    <span className="update-notice">
      {install.kind === "failed" ? <span className="error-text">Update failed: {install.reason}</span> : `valdesk ${available.version} is out`}
      <button className="text-button" onClick={start}>
        {install.kind === "failed" ? "Retry" : "Update and restart"}
      </button>
    </span>
  );
}
