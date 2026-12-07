export function readStoredList<T>(key: string, label: string): T[] {
  const stored = localStorage.getItem(key);
  if (!stored) return [];
  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed)) throw new Error(`Saved ${label} are unreadable`);
  return parsed as T[];
}

export function writeStoredList<T>(key: string, items: T[]): void {
  localStorage.setItem(key, JSON.stringify(items));
}
