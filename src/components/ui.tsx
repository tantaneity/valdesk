import type { ReactNode } from "react";

import type { AsyncState } from "../hooks";
import { useAsync } from "../hooks";
import { fetchCompetitiveTiers, fetchCurrenciesById, fetchPlayerCard, toCssColor } from "../riot/content";

const ICON_PATHS = {
  live: "M8 5.5v13l11-6.5z",
  profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8a7 7 0 0 1 14 0z",
  store: "M6 7h12l-1 13H7zm3 0V6a3 3 0 0 1 6 0v1",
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
  if (state.data === null) {
    return (
      <div className="skeleton-stack">
        {Array.from({ length: skeletonRows }, (_, index) => (
          <div key={index} className="skeleton" />
        ))}
      </div>
    );
  }
  return <>{children(state.data)}</>;
}

export function PlayerCardArt({ cardId, variant }: { cardId: string; variant: "smallArt" | "wideArt" }) {
  const card = useAsync(() => fetchPlayerCard(cardId), [cardId]);
  if (!card.data) {
    return <div className={`card-art card-art-${variant} card-art-empty`} />;
  }
  return <img className={`card-art card-art-${variant}`} src={card.data[variant]} alt={card.data.displayName} />;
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
  return (
    <span className="rank-name" style={rank ? { color: toCssColor(rank.color) } : undefined}>
      {rank?.tierName ?? "—"}
    </span>
  );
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
