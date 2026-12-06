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
