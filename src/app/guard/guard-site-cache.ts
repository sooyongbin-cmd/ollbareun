// Display-only cache: every screen entry still checks its authenticated server
// endpoint, and mutations always use the existing server authorization.
const prefixes = {
  inspection: "ollbareun.guard.site-cache.v1.inspection",
  remarks: "ollbareun.guard.site-cache.v1.remarks",
} as const;

type SiteCacheKind = keyof typeof prefixes;
type SiteCacheSession = {
  employee?: { id?: unknown } | null;
  createdAt?: unknown;
  worksite?: unknown;
};

export function guardSiteSessionKey(session: SiteCacheSession | null | undefined) {
  const site = session?.worksite as { id?: unknown } | undefined;
  const employee = session?.employee?.id;
  const created = session?.createdAt;
  if (typeof employee !== "string" || !employee || typeof created !== "string" || !created
    || typeof site?.id !== "string" || !site.id) return null;
  return JSON.stringify([employee, created, site.id]);
}

// The server uses the actual Seoul tag calendar date, not work_date.
export function guardInspectionDate(now = new Date()) {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function guardInspectionCacheKey(session: SiteCacheSession | null | undefined, now = new Date()) {
  const scope = guardSiteSessionKey(session);
  return scope ? JSON.stringify([scope, guardInspectionDate(now)]) : null;
}

export function readGuardSiteCache<T>(kind: SiteCacheKind, key: string, validate: (value: unknown) => value is T): T | null {
  try {
    const raw = window.localStorage.getItem(prefixes[kind]);
    if (!raw) return null;
    const entry = JSON.parse(raw) as { key?: unknown; data?: unknown };
    if (entry?.key === key && validate(entry.data)) return entry.data;
    window.localStorage.removeItem(prefixes[kind]);
  } catch {
    // Restricted storage or corrupted cache: fetch normally.
  }
  return null;
}

export function writeGuardSiteCache<T>(kind: SiteCacheKind, key: string, data: T) {
  try {
    window.localStorage.setItem(prefixes[kind], JSON.stringify({ key, savedAt: new Date().toISOString(), data }));
  } catch {
    // Quota/private mode must not interfere with operations.
  }
}

export function clearGuardSiteCache(kind: SiteCacheKind, expectedKey?: string) {
  try {
    if (expectedKey !== undefined) {
      const raw = window.localStorage.getItem(prefixes[kind]);
      if (raw && JSON.parse(raw)?.key !== expectedKey) return;
    }
    window.localStorage.removeItem(prefixes[kind]);
  } catch { /* Ignore unavailable storage. */ }
}

export function clearGuardSiteCaches() {
  clearGuardSiteCache("inspection");
  clearGuardSiteCache("remarks");
}

export function isSiteOptions(value: unknown): value is { id: string; name: string }[] {
  return Array.isArray(value) && value.every((site) => site && typeof site.id === "string" && typeof site.name === "string");
}
