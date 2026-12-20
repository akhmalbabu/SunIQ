const STORE_MAX_ENTRIES = 120;

interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

const dataStore = new Map<string, CacheEntry<unknown>>();
const inFlightStore = new Map<string, Promise<unknown>>();

function scopedKey(userId: string | null | undefined, key: string): string {
  return `${userId || "anon"}::${key}`;
}

export function getClientCache<T>(
  userId: string | null | undefined,
  key: string
): T | null {
  const entry = dataStore.get(scopedKey(userId, key));
  return entry ? (entry.data as T) : null;
}

export function getClientCacheAgeMs(
  userId: string | null | undefined,
  key: string
): number {
  const entry = dataStore.get(scopedKey(userId, key));
  return entry ? Date.now() - entry.updatedAt : Infinity;
}

export function setClientCache<T>(
  userId: string | null | undefined,
  key: string,
  data: T
): void {
  const fullKey = scopedKey(userId, key);
  if (dataStore.size >= STORE_MAX_ENTRIES && !dataStore.has(fullKey)) {
    const oldestKey = dataStore.keys().next().value;
    if (oldestKey) dataStore.delete(oldestKey);
  }
  dataStore.set(fullKey, { data, updatedAt: Date.now() });
}

export function invalidateClientCache(
  userId: string | null | undefined,
  prefix?: string
): void {
  const userPrefix = `${userId || "anon"}::`;
  for (const fullKey of Array.from(dataStore.keys())) {
    if (!fullKey.startsWith(userPrefix)) continue;
    if (!prefix || fullKey.slice(userPrefix.length).startsWith(prefix)) {
      dataStore.delete(fullKey);
    }
  }
}

export function clearAllClientCache(): void {
  dataStore.clear();
  inFlightStore.clear();
}

export async function fetchWithClientCache<T>(
  userId: string | null | undefined,
  key: string,
  fetcher: () => Promise<T>,
  options?: { force?: boolean }
): Promise<T> {
  const fullKey = scopedKey(userId, key);
  if (!options?.force) {
    const existing = inFlightStore.get(fullKey) as Promise<T> | undefined;
    if (existing) return existing;
  }

  const promise = fetcher()
    .then((result) => {
      setClientCache(userId, key, result);
      return result;
    })
    .finally(() => {
      if (inFlightStore.get(fullKey) === promise) {
        inFlightStore.delete(fullKey);
      }
    });

  inFlightStore.set(fullKey, promise);
  return promise;
}
