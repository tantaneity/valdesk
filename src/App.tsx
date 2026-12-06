import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import "./App.css";
import { Icon, PlayerCardArt } from "./components/ui";
import type { IconName } from "./components/ui";
import { RiotClientContext, useAsync, useRiotClient } from "./hooks";
import { connectLiveClient, signInWithRiot, signOutFromRiot } from "./riot/liveClient";
import type { LiveConnection } from "./riot/liveClient";
import { MockRiotClient } from "./riot/mockClient";
import type { RiotClient } from "./riot/types";
import { LiveView } from "./views/LiveView";
import { ProfileView } from "./views/ProfileView";
import { StoreView } from "./views/StoreView";

const ROUTES = [
  { id: "live", label: "Live", icon: "live", view: LiveView },
  { id: "profile", label: "Profile", icon: "profile", view: ProfileView },
  { id: "store", label: "Store", icon: "store", view: StoreView },
] as const satisfies readonly { id: string; label: string; icon: IconName; view: () => ReactNode }[];

type RouteId = (typeof ROUTES)[number]["id"];

interface Connection {
  client: RiotClient;
  isWebLogin: boolean;
  demoReason: string | null;
}

const BROWSER_PREVIEW_REASON = "Browser preview";
const SIGNED_OUT_REASON = "Signed out";

function demoConnection(reason: string): Connection {
  return { client: new MockRiotClient(), isWebLogin: false, demoReason: reason };
}

async function openConnection(open: () => Promise<LiveConnection>): Promise<Connection> {
  try {
    return { ...(await open()), demoReason: null };
  } catch (reason) {
    return demoConnection(String(reason));
  }
}

async function connect(): Promise<Connection> {
  return isTauri() ? openConnection(connectLiveClient) : demoConnection(BROWSER_PREVIEW_REASON);
}

async function signOut(): Promise<Connection> {
  await signOutFromRiot();
  return demoConnection(SIGNED_OUT_REASON);
}

interface AccountPanelProps {
  connection: Connection;
  onConnectionChange: (connection: Connection) => void;
}

function AccountPanel({ connection, onConnectionChange }: AccountPanelProps) {
  const client = useRiotClient();
  const identity = useAsync(() => client.getIdentity(), [client]);
  const [isBusy, setIsBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const runAction = async (action: () => Promise<Connection>) => {
    setIsBusy(true);
    try {
      onConnectionChange(await action());
      setActionError(null);
    } catch (reason) {
      setActionError(String(reason));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="identity-footer">
      {connection.demoReason && (
        <div className="demo-banner">
          <strong>Demo data</strong>
          <small title={connection.demoReason}>{connection.demoReason}</small>
          {isTauri() && (
            <div className="demo-actions">
              <button className="sign-in" disabled={isBusy} onClick={() => runAction(() => openConnection(signInWithRiot))}>
                Sign in with Riot
              </button>
              <button className="text-button" disabled={isBusy} onClick={() => runAction(connect)}>
                Retry
              </button>
            </div>
          )}
        </div>
      )}
      {actionError && <p className="error-text">{actionError}</p>}
      {identity.data && (
        <div className="identity-chip">
          <PlayerCardArt cardId={identity.data.playerCardId} variant="smallArt" />
          <div>
            <span>
              {identity.data.gameName}
              <span className="tag">#{identity.data.tagLine}</span>
            </span>
            <small className="muted">Level {identity.data.accountLevel}</small>
          </div>
          {connection.isWebLogin && (
            <button className="text-button" disabled={isBusy} onClick={() => runAction(signOut)}>
              Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [routeId, setRouteId] = useState<RouteId>("live");

  useEffect(() => {
    let isCurrent = true;
    connect().then((connected) => {
      if (isCurrent) setConnection(connected);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const route = ROUTES.find((candidate) => candidate.id === routeId) ?? ROUTES[0];
  const ActiveView = route.view;

  return (
    <RiotClientContext.Provider value={connection?.client ?? null}>
      <div className="app">
        <aside className="sidebar">
          <div className="brand">VALDESK</div>
          <nav>
            {ROUTES.map((candidate) => (
              <button
                key={candidate.id}
                className={candidate.id === routeId ? "nav-item active" : "nav-item"}
                onClick={() => setRouteId(candidate.id)}
              >
                <Icon name={candidate.icon} />
                {candidate.label}
              </button>
            ))}
          </nav>
          {connection && <AccountPanel connection={connection} onConnectionChange={setConnection} />}
        </aside>
        <main className="content">
          <header className="content-header">{route.label}</header>
          {connection && <ActiveView />}
        </main>
      </div>
    </RiotClientContext.Provider>
  );
}
