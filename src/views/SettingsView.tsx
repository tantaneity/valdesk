import { invoke, isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import type { ReactNode } from "react";

import { useAppUpdate } from "../appUpdate";
import type { AppUpdate } from "../appUpdate";
import { SUPPORT_URL } from "../constants";
import { describeSync, useSync } from "../hooks";

const PERCENT = 100;
const DEMO_COMMAND = 'claude mcp add -s user valdesk "--" "valdesk" --mcp';

interface SettingProps {
  title: string;
  actions: ReactNode;
  children: ReactNode;
}

function Setting({ title, actions, children }: SettingProps) {
  return (
    <section className="setting">
      <div>
        <h2>{title}</h2>
        {children}
      </div>
      <div className="setting-actions">{actions}</div>
    </section>
  );
}

function describeUpdate({ availableVersion, install, isChecking, checkError }: AppUpdate): string {
  if (install.kind === "failed") return `Update failed: ${install.reason}`;
  if (install.kind === "downloading") {
    const percent = install.total > 0 ? Math.round((install.done / install.total) * PERCENT) : 0;
    return `Updating to ${availableVersion}, ${percent}%`;
  }
  if (availableVersion) return `${availableVersion} is out`;
  if (isChecking) return "Checking for updates";
  return checkError ? `Couldn't check for updates: ${checkError}` : "This is the latest version";
}

function UpdateSetting() {
  const update = useAppUpdate();
  const isDownloading = update.install.kind === "downloading";
  return (
    <Setting
      title={update.currentVersion ? `valdesk ${update.currentVersion}` : "valdesk"}
      actions={
        update.availableVersion ? (
          <button className="button primary" disabled={isDownloading} onClick={update.startInstall}>
            {update.install.kind === "failed" ? "Try again" : "Update and restart"}
          </button>
        ) : (
          <button className="button" disabled={update.isChecking} onClick={update.checkNow}>
            Check for updates
          </button>
        )
      }
    >
      <p role="status">{describeUpdate(update)}</p>
    </Setting>
  );
}

function SyncSetting() {
  const sync = useSync();
  return (
    <Setting
      title="Matches"
      actions={
        <button className="button" disabled={sync.isSyncing} onClick={sync.startSync}>
          Sync now
        </button>
      }
    >
      <p role="status">{describeSync(sync)}</p>
    </Setting>
  );
}

async function addToClaude(): Promise<string> {
  if (isTauri()) await invoke("add_to_claude");
  return "Press Install in Claude. If it didn't open, drag valdesk.mcpb from Downloads into Claude settings, Extensions";
}

async function copyCommand(): Promise<string> {
  const command = isTauri() ? await invoke<string>("claude_code_command") : DEMO_COMMAND;
  await navigator.clipboard.writeText(command);
  return "Copied, run it in a terminal";
}

function ClaudeSetting() {
  const [status, setStatus] = useState("");
  const run = async (action: () => Promise<string>) => {
    try {
      setStatus(await action());
    } catch (reason) {
      setStatus(`Failed: ${reason instanceof Error ? reason.message : String(reason)}`);
    }
  };

  return (
    <Setting
      title="Claude"
      actions={
        <>
          <button className="button" onClick={() => run(addToClaude)}>
            Add to Claude app
          </button>
          <button className="button" onClick={() => run(copyCommand)}>
            Copy Claude Code command
          </button>
        </>
      }
    >
      <p>
        Ask it “why do I die first on Lotus?” or “make a red loadout for Reyna”. Loadouts come back as drafts in the
        Loadout tab, and nothing goes on until you save one there.
      </p>
      <p>What it reads, your matches and the skins you own, goes to Anthropic. Other players show up without names.</p>
      <p role="status">{status}</p>
    </Setting>
  );
}

async function openSupportPage() {
  if (isTauri()) {
    await openUrl(SUPPORT_URL);
    return;
  }
  window.open(SUPPORT_URL, "_blank", "noopener");
}

export function SettingsView() {
  return (
    <div className="settings">
      <UpdateSetting />
      <SyncSetting />
      <ClaudeSetting />
      <Setting
        title="Support"
        actions={
          <button className="button" onClick={openSupportPage}>
            Open Ko-fi
          </button>
        }
      >
        <p>valdesk is free. Tips are welcome.</p>
      </Setting>
    </div>
  );
}
