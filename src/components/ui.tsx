import { useEffect, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";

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
import type { SmurfRead } from "../riot/smurf";
import type { LevelBorder } from "../riot/content";
import { ALL_MODES } from "../riot/modes";
import type { ModeCount } from "../riot/modes";

const ICON_PATHS = {
  switch: "M8 10l4-4 4 4M8 14l4 4 4-4",
  refresh: "M19 12a7 7 0 1 1-2.05-4.95M19 5v4h-4",
  play: "M8 5.5v13l11-6.5z",
  stop: "M7 7h10v10H7z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4.2-4.2",
  live: "M3 12h4l2.5-6 5 12 2.5-6h4",
  profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0",
  matches: "M5 6h14M5 12h14M5 18h9",
  stats: "M5 20v-8M12 20V4M19 20v-11",
  loadout: "M12 3v5M12 16v5M3 12h5M16 12h5M12 12h.01",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  store: "M5 8h14l-1.2 12H6.2zM9 8a3 3 0 0 1 6 0",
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
    <button className="icon-button" onClick={onClick} aria-label={label} data-tip={label}>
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
  return <img className={`rank-badge rank-badge-${size}`} src={icon} alt={rank.tierName} data-tip={rank.tierName} />;
}

export function RankName({ tier }: { tier: number }) {
  const tiers = useAsync(fetchCompetitiveTiers, []);
  const rank = tiers.data?.get(tier);
  return <span className="rank-name">{rank ? formatTitleCase(rank.tierName) : "Unrated"}</span>;
}

export function SmurfTag({ read }: { read: SmurfRead }) {
  const isSmurf = read.label === "smurf?";
  return (
    <span className={isSmurf ? "smurf-tag is-smurf" : "smurf-tag"} data-tip={`${isSmurf ? "May be a smurf" : "Plays above their rank"}: ${read.reasons}`}>
      {read.label}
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

export interface TabOption<T extends string> {
  id: T;
  label: string;
}

interface TabsProps<T extends string> {
  options: readonly TabOption<T>[];
  active: T;
  onChange: (id: T) => void;
}

export function Tabs<T extends string>({ options, active, onChange }: TabsProps<T>) {
  return (
    <div className="tabs" role="tablist">
      {options.map((option) => (
        <button
          key={option.id}
          role="tab"
          aria-selected={option.id === active}
          className={option.id === active ? "tab active" : "tab"}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface ModePickerProps {
  modes: ModeCount[];
  active: string;
  onChange: (mode: string) => void;
}

export function ModePicker({ modes, active, onChange }: ModePickerProps) {
  return (
    <div className="mode-picker" role="group" aria-label="Game mode">
      {modes.map((mode) => (
        <button
          key={mode.queueId}
          className={mode.queueId === active ? "mode active" : "mode"}
          aria-pressed={mode.queueId === active}
          onClick={() => onChange(mode.queueId)}
        >
          {mode.queueId === ALL_MODES ? "All modes" : <QueueName queueId={mode.queueId} />}
          <small>{mode.games}</small>
        </button>
      ))}
    </div>
  );
}

export interface LegendItem {
  swatch: string;
  label: string;
}

export function Legend({ items }: { items: readonly LegendItem[] }) {
  return (
    <ul className="legend">
      {items.map((item) => (
        <li key={item.label}>
          <i className={`swatch-${item.swatch}`} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

interface TabSectionsProps<T extends string> {
  options: readonly TabOption<T>[];
  children: (tab: T) => ReactNode;
}

export function TabSections<T extends string>({ options, children }: TabSectionsProps<T>) {
  const [active, setActive] = useState<T>(options[0].id);
  const current = options.some((option) => option.id === active) ? active : options[0].id;
  return (
    <>
      <Tabs options={options} active={current} onChange={setActive} />
      <div className="stack tab-panel" key={current}>
        {children(current)}
      </div>
    </>
  );
}

const TILT_DEGREES = 8;
const HALF = 0.5;

export function tiltTowardPointer(event: MouseEvent<HTMLElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  const horizontal = (event.clientX - bounds.left) / bounds.width - HALF;
  const vertical = (event.clientY - bounds.top) / bounds.height - HALF;
  event.currentTarget.style.setProperty("--tilt-x", `${(-vertical * TILT_DEGREES).toFixed(2)}deg`);
  event.currentTarget.style.setProperty("--tilt-y", `${(horizontal * TILT_DEGREES).toFixed(2)}deg`);
  event.currentTarget.style.setProperty("--glare-x", `${((horizontal + HALF) * 100).toFixed(0)}%`);
}

export function resetTilt(event: MouseEvent<HTMLElement>) {
  event.currentTarget.style.setProperty("--tilt-x", "0deg");
  event.currentTarget.style.setProperty("--tilt-y", "0deg");
}

export const tierStyle = (color: string | undefined): CSSProperties | undefined =>
  color ? ({ "--tier": `#${color.slice(0, 6)}` } as CSSProperties) : undefined;

const COUNT_UP_MS = 700;
const NUMBER_TOKEN = /\d[\d,]*(?:\.\d+)?/g;
const easeOut = (progress: number) => 1 - (1 - progress) ** 3;

function scaleToken(token: string, factor: number): string {
  const decimals = token.split(".")[1]?.length ?? 0;
  const value = Number(token.replace(/,/g, "")) * factor;
  return token.includes(",")
    ? value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : value.toFixed(decimals);
}

export function CountUp({ text }: { text: string }) {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setProgress(1);
      return;
    }
    let frame = 0;
    const startedAt = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startedAt) / COUNT_UP_MS);
      setProgress(elapsed);
      if (elapsed < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [text]);
  if (progress >= 1) return <>{text}</>;
  return <>{text.replace(NUMBER_TOKEN, (token) => scaleToken(token, easeOut(progress)))}</>;
}

export interface Figure {
  label: string;
  value: string;
  hint?: string;
}

export function Figures({ figures, isCompact = false }: { figures: readonly Figure[]; isCompact?: boolean }) {
  return (
    <div className={isCompact ? "summary-strip compact" : "summary-strip"}>
      {figures.map((figure) => (
        <div key={figure.label} data-tip={figure.hint}>
          <strong>
            <CountUp text={figure.value} />
          </strong>
          <span className="label">{figure.label}</span>
        </div>
      ))}
    </div>
  );
}

const TIP_FLIP_MARGIN = 64;
const TIP_EDGE_MARGIN = 160;

interface TipPosition {
  text: string;
  x: number;
  y: number;
  isBelow: boolean;
}

function readTip(element: Element | null): TipPosition | null {
  const target = element?.closest("[data-tip]");
  const text = target?.getAttribute("data-tip");
  if (!target || !text) return null;
  const bounds = target.getBoundingClientRect();
  const isBelow = bounds.top < TIP_FLIP_MARGIN;
  const center = bounds.left + bounds.width / 2;
  return {
    text,
    x: Math.min(Math.max(center, TIP_EDGE_MARGIN), window.innerWidth - TIP_EDGE_MARGIN),
    y: isBelow ? bounds.bottom : bounds.top,
    isBelow,
  };
}

export function TooltipLayer() {
  const [tip, setTip] = useState<TipPosition | null>(null);
  useEffect(() => {
    const showTip = (event: PointerEvent) => setTip(readTip(event.target as Element));
    const hideTip = () => setTip(null);
    const hideWhenLeaving = (event: PointerEvent) => {
      if (!event.relatedTarget) hideTip();
    };
    document.addEventListener("pointerover", showTip);
    document.addEventListener("pointerout", hideWhenLeaving);
    document.addEventListener("pointerdown", hideTip);
    window.addEventListener("scroll", hideTip, true);
    return () => {
      document.removeEventListener("pointerover", showTip);
      document.removeEventListener("pointerout", hideWhenLeaving);
      document.removeEventListener("pointerdown", hideTip);
      window.removeEventListener("scroll", hideTip, true);
    };
  }, []);
  if (!tip) return null;
  return (
    <div
      key={`${tip.text}:${tip.x}:${tip.y}`}
      className={tip.isBelow ? "tooltip is-below" : "tooltip"}
      role="tooltip"
      style={{ left: tip.x, top: tip.y }}
    >
      {tip.text}
    </div>
  );
}

interface ModalProps {
  label: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ label, className = "", onClose, children }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className={`modal ${className}`}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
    >
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
