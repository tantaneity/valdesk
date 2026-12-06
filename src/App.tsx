import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import "./App.css";
import { Icon, PlayerCardArt } from "./components/ui";
import type { IconName } from "./components/ui";
import { RiotClientContext, useAsync, useRiotClient } from "./hooks";
import { connectLiveClient } from "./riot/liveClient";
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
  demoReason: string | null;
}

const BROWSER_PREVIEW_REASON = "Browser preview";

async function connect(): Promise<Connection> {
  if (!isTauri()) {
    return { client: new MockRiotClient(), demoReason: BROWSER_PREVIEW_REASON };
  }
  try {
    return { client: await connectLiveClient(), demoReason: null };
  } catch (reason) {
    return { client: new MockRiotClient(), demoReason: String(reason) };
  }
}

function IdentityChip({ demoReason, onReconnect }: { demoReason: string | null; onReconnect: () => void }) {
  const client = useRiotClient();
  const identity = useAsync(() => client.getIdentity(), [client]);
  return (
    <div className="identity-footer">
      {demoReason && (
        <button className="demo-banner" onClick={onReconnect} title={demoReason}>
          <strong>Demo data</strong>
          <small>{demoReason}</small>
        </button>
      )}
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
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [routeId, setRouteId] = useState<RouteId>("live");
  const [connectAttempt, setConnectAttempt] = useState(0);

  useEffect(() => {
    connect().then(setConnection);
  }, [connectAttempt]);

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
          {connection && (
            <IdentityChip demoReason={connection.demoReason} onReconnect={() => setConnectAttempt((count) => count + 1)} />
          )}
        </aside>
        <main className="content">
          <header className="content-header">{route.label}</header>
          {connection && <ActiveView />}
        </main>
      </div>
    </RiotClientContext.Provider>
  );
}
