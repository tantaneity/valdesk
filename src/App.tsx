import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import "./App.css";
import { PlayerSearch } from "./components/PlayerSearch";
import { PlayerCardArt } from "./components/ui";
import { UpdateNotice } from "./components/UpdateNotice";
import { SUPPORT_URL } from "./constants";
import {
  NavigatorContext,
  RiotClientContext,
  SyncContext,
  useAsync,
  useMatchSync,
  useRiotClient,
  useSync,
} from "./hooks";
import type { Detail } from "./hooks";
import { connectLiveClient, signInWithRiot, signOutFromRiot } from "./riot/liveClient";
import type { LiveConnection } from "./riot/liveClient";
import { MockRiotClient } from "./riot/mockClient";
import type { RiotClient } from "./riot/types";
import { CoachView } from "./views/CoachView";
import { LiveView } from "./views/LiveView";
import { LoadoutView } from "./views/LoadoutView";
import { MatchesView } from "./views/MatchesView";
import { MatchView } from "./views/MatchView";
import { PlayerView } from "./views/PlayerView";
import { ProfileView } from "./views/ProfileView";
import { StatsView } from "./views/StatsView";
import { StoreView } from "./views/StoreView";

const ROUTES = [
  { id: "live", label: "Live", view: LiveView },
  { id: "profile", label: "Profile", view: ProfileView },
  { id: "matches", label: "Matches", view: MatchesView },
  { id: "stats", label: "Stats", view: StatsView },
  { id: "coach", label: "Coach", view: CoachView },
  { id: "loadout", label: "Loadout", view: LoadoutView },
  { id: "store", label: "Store", view: StoreView },
] as const satisfies readonly { id: string; label: string; view: () => ReactNode }[];

type RouteId = (typeof ROUTES)[number]["id"];

interface Connection {
  client: RiotClient;
  isWebLogin: boolean;
  demoReason: string | null;
}

const BROWSER_PREVIEW_REASON = "Browser preview";
const SIGNED_OUT_REASON = "Signed out";
const ROUTE_NUMBER_WIDTH = 2;
const DETAIL_TITLES: Record<Detail["kind"], string> = { match: "Match", player: "Player" };

function DetailView({ detail }: { detail: Detail }) {
  return detail.kind === "match" ? (
    <MatchView matchId={detail.matchId} focusPuuid={detail.focusPuuid} />
  ) : (
    <PlayerView puuid={detail.puuid} />
  );
}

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

interface AccountProps {
  connection: Connection;
  onConnectionChange: (connection: Connection) => void;
}

function Account({ connection, onConnectionChange }: AccountProps) {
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
    <div className="account">
      {actionError && <span className="error-text">{actionError}</span>}
      {connection.demoReason && (
        <span className="demo-flag" title={connection.demoReason}>
          Demo
        </span>
      )}
      {connection.demoReason && isTauri() && (
        <>
          <button className="text-button" disabled={isBusy} onClick={() => runAction(connect)}>
            Retry
          </button>
          <button className="button primary" disabled={isBusy} onClick={() => runAction(() => openConnection(signInWithRiot))}>
            Sign in with Riot
          </button>
        </>
      )}
      {identity.data && (
        <>
          <span>
            {identity.data.gameName}
            <span className="tag">#{identity.data.tagLine}</span>
          </span>
          <PlayerCardArt cardId={identity.data.playerCardId} variant="smallArt" />
        </>
      )}
      {connection.isWebLogin && (
        <button className="text-button" disabled={isBusy} onClick={() => runAction(signOut)}>
          Sign out
        </button>
      )}
    </div>
  );
}

async function openSupportPage() {
  if (isTauri()) {
    await openUrl(SUPPORT_URL);
    return;
  }
  window.open(SUPPORT_URL, "_blank", "noopener");
}

function StatusBar() {
  const sync = useSync();
  const percent = sync.progress && sync.progress.total > 0 ? (sync.progress.done / sync.progress.total) * 100 : 0;
  let message = "Matches up to date";
  if (sync.isSyncing) {
    message = sync.progress ? `Syncing matches ${sync.progress.done} / ${sync.progress.total}` : "Checking match history";
  } else if (sync.error) {
    message = `Sync failed: ${sync.error}`;
  } else if (sync.report && sync.report.newMatches > 0) {
    message = `Saved ${sync.report.newMatches} new matches`;
  }
  return (
    <footer className="statusbar">
      <span>{message}</span>
      <UpdateNotice />
      {sync.isSyncing && (
        <div className="sync-track">
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
      <span className="card-actions">
        <button className="text-button" onClick={openSupportPage}>
          Support on Ko-fi
        </button>
        <button className="text-button" disabled={sync.isSyncing} onClick={sync.startSync}>
          Sync now
        </button>
      </span>
    </footer>
  );
}

export default function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [routeId, setRouteId] = useState<RouteId>("live");
  const [details, setDetails] = useState<Detail[]>([]);
  const navigator = {
    open: (detail: Detail) => setDetails((stack) => [...stack, detail]),
    back: () => setDetails((stack) => stack.slice(0, -1)),
  };
  const sync = useMatchSync(connection?.client ?? null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [details.length, routeId]);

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
  const detail = details[details.length - 1] as Detail | undefined;

  return (
    <RiotClientContext.Provider value={connection?.client ?? null}>
      <SyncContext.Provider value={sync}>
        <NavigatorContext.Provider value={navigator}>
        <div className="app">
          <header className="masthead">
            <div className="masthead-start">
              <div className="wordmark">
                valdesk<span>.</span>
              </div>
              {connection && <PlayerSearch />}
            </div>
            <nav>
              {ROUTES.map((candidate, index) => (
                <button
                  key={candidate.id}
                  className={candidate.id === routeId ? "nav-item active" : "nav-item"}
                  onClick={() => {
                    setRouteId(candidate.id);
                    setDetails([]);
                  }}
                >
                  <b>{String(index + 1).padStart(ROUTE_NUMBER_WIDTH, "0")}</b>
                  {candidate.label}
                </button>
              ))}
            </nav>
            {connection && <Account connection={connection} onConnectionChange={setConnection} />}
          </header>
          <main className="page">
            <div className="page-title">
              <h1>{detail ? DETAIL_TITLES[detail.kind] : route.label}</h1>
              {detail && (
                <button className="text-button" onClick={navigator.back}>
                  ← Back
                </button>
              )}
            </div>
            {connection && (detail ? <DetailView key={details.length} detail={detail} /> : <ActiveView />)}
          </main>
          {connection && <StatusBar />}
        </div>
        </NavigatorContext.Provider>
      </SyncContext.Provider>
    </RiotClientContext.Provider>
  );
}
