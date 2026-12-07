import type { ReactNode } from "react";

import type { AsyncState } from "../hooks";
import { useAsync } from "../hooks";
import { formatQueue, formatTitleCase } from "../format";
import {
  fetchCompetitiveTiers,
  fetchCurrenciesById,
  fetchLevelBorders,
  fetchPlayerCard,
  fetchQueueNames,
} from "../riot/content";
import type { LevelBorder } from "../riot/content";

const ICON_PATHS = {
  refresh: "M19 12a7 7 0 1 1-2.05-4.95M19 5v4h-4",
  play: "M8 5.5v13l11-6.5z",
  stop: "M7 7h10v10H7z",
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

export function IconButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button className="icon-button" onClick={onClick} aria-label={label} title={label}>
      <Icon name={icon} />
    </button>
  );
}

interface CardProps {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Card({ title, action, className, children }: CardProps) {
  return (
    <section className={`card ${className ?? ""}`}>
      <header className="card-header">
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

interface AsyncContentProps<T> {
  state: AsyncState<T>;
  skeletonRows?: number;
  children: (data: T) => ReactNode;
}

const DEFAULT_SKELETON_ROWS = 3;

export function AsyncContent<T>({ state, skeletonRows = DEFAULT_SKELETON_ROWS, children }: AsyncContentProps<T>) {
  if (state.error) {
    return <p className="error-text">{state.error}</p>;
  }
  if (!state.hasResult) {
    return (
      <div className="skeleton-stack">
        {Array.from({ length: skeletonRows }, (_, index) => (
          <div key={index} className="skeleton" />
        ))}
      </div>
    );
  }
  return <>{children(state.data as T)}</>;
}

export function PlayerCardArt({ cardId, variant }: { cardId: string; variant: "smallArt" | "wideArt" }) {
  const card = useAsync(() => fetchPlayerCard(cardId), [cardId]);
  if (!card.data) {
    return <div className={`card-art card-art-${variant} card-art-empty`} />;
  }
  return <img className={`card-art card-art-${variant}`} src={card.data[variant]} alt={card.data.displayName} />;
}

function pickLevelBorder(borders: LevelBorder[], borderId: string | null, level: number): LevelBorder | undefined {
  const preferred = borders.find((border) => border.uuid === borderId);
  if (preferred) return preferred;
  return [...borders]
    .filter((border) => border.startingLevel <= level)
    .sort((left, right) => right.startingLevel - left.startingLevel)[0];
}

interface PlayerBannerProps {
  cardId: string;
  level: number;
  levelBorderId: string | null;
}

export function PlayerBanner({ cardId, level, levelBorderId }: PlayerBannerProps) {
  const card = useAsync(async () => (cardId ? fetchPlayerCard(cardId) : null), [cardId]);
  const borders = useAsync(fetchLevelBorders, []);
  const border = borders.data ? pickLevelBorder(borders.data, levelBorderId, level) : undefined;
  return (
    <div className="banner-vertical">
      <div className="banner-frame">
        {card.data && <img className="banner-art" src={card.data.largeArt} alt={card.data.displayName} />}
      </div>
      {level > 0 && (
        <span
          className="level-plate"
          style={border ? { backgroundImage: `url(${border.levelNumberAppearance})` } : { backgroundColor: "var(--ink)" }}
        >
          {level}
        </span>
      )}
    </div>
  );
}

export function QueueName({ queueId }: { queueId: string }) {
  const names = useAsync(fetchQueueNames, []);
  return <>{names.data?.get(queueId) ?? formatQueue(queueId)}</>;
}

export function RankBadge({ tier, size }: { tier: number; size: "small" | "large" }) {
  const tiers = useAsync(fetchCompetitiveTiers, []);
  const rank = tiers.data?.get(tier);
  const icon = size === "small" ? rank?.smallIcon : rank?.largeIcon;
  if (!rank || !icon) {
    return <div className={`rank-badge rank-badge-${size}`} />;
  }
  return <img className={`rank-badge rank-badge-${size}`} src={icon} alt={rank.tierName} title={rank.tierName} />;
}

export function RankName({ tier }: { tier: number }) {
  const tiers = useAsync(fetchCompetitiveTiers, []);
  const rank = tiers.data?.get(tier);
  return <span className="rank-name">{rank ? formatTitleCase(rank.tierName) : "Unrated"}</span>;
}

export function CurrencyAmount({ currencyId, amount }: { currencyId: string; amount: string }) {
  const currencies = useAsync(fetchCurrenciesById, []);
  const currency = currencies.data?.get(currencyId);
  return (
    <span className="currency">
      {currency && <img src={currency.displayIcon} alt={currency.displayName} />}
      {amount}
    </span>
  );
}

export function ProgressBar({ value, max }: { value: number; max: number }) {
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="progress">
      <div className="progress-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}
