const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const MS_PER_HOUR = SECONDS_PER_HOUR * 1000;
const HOURS_PER_DAY = 24;

const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  return `${hours}h ${minutes}m`;
}

export function formatRelative(timestamp: number): string {
  const hoursAgo = Math.round((Date.now() - timestamp) / MS_PER_HOUR);
  if (hoursAgo < HOURS_PER_DAY) {
    return relativeTime.format(-hoursAgo, "hour");
  }
  return relativeTime.format(-Math.round(hoursAgo / HOURS_PER_DAY), "day");
}

export function formatSigned(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

export function formatQueue(queueId: string): string {
  return queueId ? queueId[0].toUpperCase() + queueId.slice(1) : "Custom";
}

export const formatNumber = new Intl.NumberFormat("en").format;

const PERCENT_SCALE = 100;

export function formatPercent(share: number): string {
  return `${Math.round(share * PERCENT_SCALE)}%`;
}

export function formatDecimal(value: number, digits = 1): string {
  return value.toFixed(digits);
}

export function formatTitleCase(text: string): string {
  return text.toLowerCase().replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

const shortDate = new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" });
const shortTime = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hour12: false });

export function formatMatchDate(timestamp: number): string {
  return `${shortDate.format(timestamp)} ${shortTime.format(timestamp)}`;
}

export function formatSignedPercent(share: number): string {
  const points = (share * PERCENT_SCALE).toFixed(1);
  return share > 0 ? `+${points}%` : `${points}%`;
}

export function formatClock(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(totalSeconds / SECONDS_PER_MINUTE)}:${String(totalSeconds % SECONDS_PER_MINUTE).padStart(2, "0")}`;
}
