import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import { useAsync } from "../hooks";
import { renderShareCard } from "../shareCard";
import type { ShareCard } from "../shareCard";
import { AsyncContent } from "./ui";

const DOWNLOAD_NAME = "valdesk.png";

type BuildCard = () => ShareCard | Promise<ShareCard>;

interface Picture {
  blob: Blob;
  url: string;
}

async function copyPicture({ blob }: Picture): Promise<string> {
  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
  return "Copied, paste it anywhere";
}

async function savePicture({ blob, url }: Picture): Promise<string> {
  if (isTauri()) {
    await invoke("save_picture", new Uint8Array(await blob.arrayBuffer()));
  } else {
    Object.assign(document.createElement("a"), { href: url, download: DOWNLOAD_NAME }).click();
  }
  return "Saved to Downloads";
}

function ShareDialog({ buildCard, onClose }: { buildCard: BuildCard; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState("");
  const picture = useAsync(async () => {
    const blob = await renderShareCard(await buildCard());
    return { blob, url: URL.createObjectURL(blob) };
  }, []);
  const url = picture.data?.url;

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const run = async (action: (picture: Picture) => Promise<string>) => {
    if (!picture.data) return;
    try {
      setStatus(await action(picture.data));
    } catch (reason) {
      setStatus(`Failed: ${reason instanceof Error ? reason.message : String(reason)}`);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="share-dialog"
      aria-label="Share picture"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
    >
      <div className="share-body">
        <div className="share-preview">
          <AsyncContent state={picture}>{(ready) => <img src={ready.url} alt="Picture to share" />}</AsyncContent>
        </div>
        <footer>
          <button className="button primary" disabled={!picture.data} onClick={() => run(copyPicture)}>
            Copy picture
          </button>
          <button className="button" disabled={!picture.data} onClick={() => run(savePicture)}>
            Save
          </button>
          <span className="muted" role="status">
            {status}
          </span>
          <button className="text-button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </footer>
      </div>
    </dialog>
  );
}

export function ShareButton({ buildCard }: { buildCard: BuildCard }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button className="button" onClick={() => setIsOpen(true)}>
        Share
      </button>
      {isOpen && <ShareDialog buildCard={buildCard} onClose={() => setIsOpen(false)} />}
    </>
  );
}
