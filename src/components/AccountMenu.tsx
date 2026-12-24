import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { addAccount, connect, listAccounts, signOut, switchAccount } from "../connection";
import type { Connection } from "../connection";
import { useAsync, useRiotClient } from "../hooks";
import { describeLiveAccount } from "../riot/liveClient";
import type { SavedAccount } from "../riot/types";
import { Icon, PlayerCardArt } from "./ui";

function AccountName({ gameName, tagLine }: { gameName: string; tagLine: string }) {
  return (
    <span className="account-name">
      {gameName || "Riot account"}
      {tagLine && <span className="tag">#{tagLine}</span>}
    </span>
  );
}

interface AccountMenuProps {
  connection: Connection;
  onConnectionChange: (connection: Connection) => void;
}

export function AccountMenu({ connection, onConnectionChange }: AccountMenuProps) {
  const client = useRiotClient();
  const identity = useAsync(() => client.getIdentity(), [client]);
  const accounts = useAsync(listAccounts, [client]);
  const [isOpen, setIsOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSignedOut = connection.demoReason !== null && isTauri();
  const others = (accounts.data ?? []).filter((account) => account.puuid !== client.puuid);
  const isListVisible = isOpen || (isSignedOut && others.length > 0);

  useEffect(() => {
    if (!identity.data || client.isDemo) return;
    const { puuid, gameName, tagLine, playerCardId } = identity.data;
    describeLiveAccount({ puuid, gameName, tagLine, cardId: playerCardId }).catch((reason: unknown) =>
      setError(String(reason)),
    );
  }, [client, identity.data]);

  const run = async (action: () => Promise<Connection>) => {
    setIsBusy(true);
    setError(null);
    try {
      onConnectionChange(await action());
      setIsOpen(false);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setIsBusy(false);
    }
  };

  const toggle = () => {
    setIsOpen(!isOpen);
    setError(null);
  };

  const renderOther = (account: SavedAccount) => (
    <button key={account.puuid} className="account-option" disabled={isBusy} onClick={() => run(() => switchAccount(account))}>
      <PlayerCardArt cardId={account.cardId} variant="smallArt" />
      <AccountName gameName={account.gameName} tagLine={account.tagLine} />
    </button>
  );

  return (
    <div className="account">
      {error && <span className="error-text">{error}</span>}
      {isListVisible && (
        <div className="account-list">
          {others.map(renderOther)}
          {!isSignedOut && (
            <div className="account-actions">
              <button className="text-button" disabled={isBusy || !isTauri()} onClick={() => run(addAccount)}>
                Add account
              </button>
              {connection.isWebLogin && (
                <button className="text-button" disabled={isBusy} onClick={() => run(() => signOut(client.puuid))}>
                  Sign out
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {connection.demoReason && (
        <span className="demo-flag" data-tip={connection.demoReason}>
          Demo
        </span>
      )}
      {isSignedOut ? (
        <>
          <button className="text-button" disabled={isBusy} onClick={() => run(connect)}>
            Retry
          </button>
          <button className="button primary" disabled={isBusy} onClick={() => run(addAccount)}>
            Sign in with Riot
          </button>
        </>
      ) : (
        <button className="account-current" aria-expanded={isOpen} disabled={isBusy} onClick={toggle}>
          <PlayerCardArt cardId={identity.data?.playerCardId ?? ""} variant="smallArt" />
          <AccountName gameName={identity.data?.gameName ?? ""} tagLine={identity.data?.tagLine ?? ""} />
          <Icon name="switch" />
        </button>
      )}
    </div>
  );
}
