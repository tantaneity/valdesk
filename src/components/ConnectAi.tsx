import { invoke, isTauri } from "@tauri-apps/api/core";
import { useState } from "react";

import { Modal } from "./ui";

const DEMO_COMMAND = 'claude mcp add -s user valdesk "--" "valdesk" --mcp';

async function addToClaude(): Promise<string> {
  if (isTauri()) await invoke("add_to_claude");
  return "Press Install in Claude. If it didn't open, drag valdesk.mcpb from Downloads into Claude settings, Extensions";
}

async function copyCommand(): Promise<string> {
  const command = isTauri() ? await invoke<string>("claude_code_command") : DEMO_COMMAND;
  await navigator.clipboard.writeText(command);
  return "Copied, run it in a terminal";
}

function ConnectAiDialog({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState("");
  const run = async (action: () => Promise<string>) => {
    try {
      setStatus(await action());
    } catch (reason) {
      setStatus(`Failed: ${reason instanceof Error ? reason.message : String(reason)}`);
    }
  };

  return (
    <Modal label="Connect Claude" className="connect-dialog" onClose={onClose}>
      <h2>Go through your games with Claude</h2>
      <p>
        Claude gets your saved matches round by round and can compare you with everyone else in them. Then ask it
        something like “why do I die first on Lotus?”
      </p>
      <p className="muted">
        What it reads is sent to Anthropic. Other players show up as agents, without names. It can't change anything in
        valdesk or your Riot account.
      </p>
      <footer>
        <button className="button primary" onClick={() => run(addToClaude)}>
          Add to Claude app
        </button>
        <button className="button" onClick={() => run(copyCommand)}>
          Copy Claude Code command
        </button>
        <form method="dialog">
          <button className="text-button">Close</button>
        </form>
      </footer>
      <p className="muted" role="status">
        {status}
      </p>
    </Modal>
  );
}

export function ConnectAi() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button className="text-button" onClick={() => setIsOpen(true)}>
        Connect Claude
      </button>
      {isOpen && <ConnectAiDialog onClose={() => setIsOpen(false)} />}
    </>
  );
}
