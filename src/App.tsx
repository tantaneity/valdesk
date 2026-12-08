import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";

import "./App.css";
import { PlayerSearch } from "./components/PlayerSearch";
import { Icon, PlayerCardArt, RankBadge, RankName, TooltipLayer } from "./components/ui";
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
import { fetchCompetitiveTiers } from "./riot/content";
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
const FIRST_RANKED_TIER = 3;
const TIER_COLOR_HEX_LENGTH = 6;
const ACCENT_PROPERTY = "--accent";
const ACCENT_STORAGE_KEY = "valdesk.accent";
const TIER_STORAGE_KEY = "valdesk.tier";

export function applyStoredAccent() {
  const stored = localStorage.getItem(ACCENT_STORAGE_KEY);
  if (stored) document.documentElement.style.setProperty(ACCENT_PROPERTY, stored);
}
const DETAIL_TITLES: Record<Detail["kind"], string> = { match: "Match", player: "Player" };

function detailKey(detail: Detail): string {
  return detail.kind === "match" ? `${detail.matchId}:${detail.focusPuuid}` : detail.puuid;
}

function DetailView({ detail }: { detail: Detail }) {
  return detail.kind === "match" ? (
    <MatchView matchId={detail.matchId} focusPuuid={detail.focusPuuid} />
  ) : (
    <PlayerView puuid={detail.puuid} />
  );
}

function withViewTransition(update: () => void) {
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || prefersReducedMotion) {
    update();
    return;
  }
  document.startViewTransition(() => flushSync(update));
}

interface RankAccentProps {
  onSettled: () => void;
  onPromoted: (tier: number) => void;
}

function RankAccent({ onSettled, onPromoted }: RankAccentProps) {
  const client = useRiotClient();
  const { dataVersion } = useSync();
  const rank = useAsync(async () => {
    const [history, tiers] = await Promise.all([client.getRankedHistory(), fetchCompetitiveTiers()]);
    const tier = history[0]?.tierAfter ?? 0;
    const color = tiers.get(tier)?.color;
    return { tier, color: tier >= FIRST_RANKED_TIER && color ? `#${color.slice(0, TIER_COLOR_HEX_LENGTH)}` : null };
  }, [client, dataVersion]);

  useEffect(() => {
    if (rank.isLoading) return;
    if (!rank.data) {
      onSettled();
      return;
    }
    const root = document.documentElement.style;
    if (rank.data.color) {
      root.setProperty(ACCENT_PROPERTY, rank.data.color);
      localStorage.setItem(ACCENT_STORAGE_KEY, rank.data.color);
    } else {
      root.removeProperty(ACCENT_PROPERTY);
      localStorage.removeItem(ACCENT_STORAGE_KEY);
    }
    const storedTier = Number(localStorage.getItem(TIER_STORAGE_KEY) ?? 0);
    if (storedTier >= FIRST_RANKED_TIER && rank.data.tier > storedTier) onPromoted(rank.data.tier);
    localStorage.setItem(TIER_STORAGE_KEY, String(rank.data.tier));
    onSettled();
  }, [rank.data, rank.isLoading]);

  return null;
}

function RankUpBurst({ tier, onDone }: { tier: number; onDone: () => void }) {
  return (
    <div
      className="rank-up"
      role="status"
      onClick={onDone}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onDone();
      }}
    >
      <div className="rank-up-ring" />
      <RankBadge tier={tier} size="large" />
      <span className="label">Rank up</span>
      <strong>
        <RankName tier={tier} />
      </strong>
    </div>
  );
}

function KeptView({ isActive, children }: { isActive: boolean; children: ReactNode }) {
  return (
    <div className={isActive ? "kept-view" : "kept-view is-parked"} aria-hidden={!isActive} inert={!isActive}>
      {children}
    </div>
  );
}

function Splash({ isDone }: { isDone: boolean }) {
  return (
    <div className={isDone ? "splash is-done" : "splash"} aria-hidden={isDone}>
      <div className="wordmark splash-mark">
        valdesk<span>.</span>
      </div>
      <div className="splash-track">
        <span />
      </div>
    </div>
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
        <span className="demo-flag" data-tip={connection.demoReason}>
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
          <PlayerCardArt cardId={identity.data.playerCardId} variant="smallArt" />
          <span className="account-name">
            {identity.data.gameName}
            {identity.data.tagLine && <span className="tag">#{identity.data.tagLine}</span>}
          </span>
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
  const [routeId, setRouteId] = useState<RouteId>("profile");
  const [details, setDetails] = useState<Detail[]>([]);
  const [visitedRoutes, setVisitedRoutes] = useState<RouteId[]>(["profile"]);
  const [isAccentReady, setIsAccentReady] = useState(false);
  const [promotedTier, setPromotedTier] = useState<number | null>(null);
  const navigator = {
    open: (detail: Detail) => withViewTransition(() => setDetails((stack) => [...stack, detail])),
    back: () => withViewTransition(() => setDetails((stack) => stack.slice(0, -1))),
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
  const detail = details[details.length - 1] as Detail | undefined;

  return (
    <RiotClientContext.Provider value={connection?.client ?? null}>
      <SyncContext.Provider value={sync}>
        <NavigatorContext.Provider value={navigator}>
        <div className="app">
          <Splash isDone={connection !== null && isAccentReady} />
          <TooltipLayer />
          {connection && <RankAccent onSettled={() => setIsAccentReady(true)} onPromoted={setPromotedTier} />}
          {promotedTier !== null && <RankUpBurst tier={promotedTier} onDone={() => setPromotedTier(null)} />}
          <aside className="sidebar">
            <div className="wordmark">
              valdesk<span>.</span>
            </div>
            {connection && <PlayerSearch />}
            <nav>
              {ROUTES.map((candidate) => (
                <button
                  key={candidate.id}
                  className={candidate.id === routeId ? "nav-item active" : "nav-item"}
                  onClick={() =>
                    withViewTransition(() => {
                      setRouteId(candidate.id);
                      setVisitedRoutes((visited) => (visited.includes(candidate.id) ? visited : [...visited, candidate.id]));
                      setDetails([]);
                    })
                  }
                >
                  <Icon name={candidate.id} />
                  {candidate.label}
                </button>
              ))}
            </nav>
            <div className="sidebar-foot">
              {connection && <StatusBar />}
              {connection && <Account connection={connection} onConnectionChange={setConnection} />}
            </div>
          </aside>
          <main className="page">
            <div className="page-title">
              <h1>{detail ? DETAIL_TITLES[detail.kind] : route.label}</h1>
              {detail && (
                <button className="button" onClick={navigator.back}>
                  ← Back
                </button>
              )}
            </div>
            {connection &&
              ROUTES.filter((candidate) => visitedRoutes.includes(candidate.id)).map((candidate) => (
                <KeptView key={candidate.id} isActive={!detail && candidate.id === routeId}>
                  <candidate.view />
                </KeptView>
              ))}
            {connection &&
              details.map((entry, index) => (
                <KeptView key={`${index}:${detailKey(entry)}`} isActive={index === details.length - 1}>
                  <DetailView detail={entry} />
                </KeptView>
              ))}
          </main>
        </div>
        </NavigatorContext.Provider>
      </SyncContext.Provider>
    </RiotClientContext.Provider>
  );
}
