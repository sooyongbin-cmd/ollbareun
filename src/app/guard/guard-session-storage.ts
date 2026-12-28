import { clearGuardSiteCaches, guardSiteSessionKey } from "./guard-site-cache";
import { clearGuardEducationCache, guardEducationSessionKey } from "./guard-education-cache";

export const guardSessionStorageKey = "ollbareun.guard.session";

const guardSessionChangedEvent = "ollbareun.guard.session.changed";
const freshLoginTTL = 15_000;
// A fresh login is a one-time, in-memory hint from a successful server
// response. It is never written to localStorage or used as authorization.
let freshLogin: { employeeId: string; createdAt: string; expiresAt: number } | null = null;

type StoredGuardSession = {
  employee?: {
    id?: unknown;
  } | null;
  createdAt?: unknown;
  lastActiveAt?: unknown;
  [key: string]: unknown;
};

function getNow() {
  return new Date();
}

function isBrowser() {
  return typeof window !== "undefined";
}

function notifyGuardSessionChanged() {
  if (!isBrowser()) {
    return;
  }

  window.dispatchEvent(new Event(guardSessionChangedEvent));
}

function getStorageItem(storage: Storage, key: string) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function removeStorageItem(storage: Storage, key: string) {
  try {
    storage.removeItem(key);
  } catch {
    // Storage may be unavailable in restricted browser modes.
  }
}

function setStorageItem(storage: Storage, key: string, value: string) {
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function parseStoredSession(value: string | null) {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as StoredGuardSession;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function hasEmployeeId(session: StoredGuardSession | null): session is StoredGuardSession & { employee: { id: string } } {
  return typeof session?.employee?.id === "string" && session.employee.id.trim() !== "";
}

function withSessionTimestamps(session: StoredGuardSession, now: Date) {
  const nowIso = now.toISOString();

  return {
    ...session,
    createdAt: typeof session.createdAt === "string" ? session.createdAt : nowIso,
    lastActiveAt: typeof session.lastActiveAt === "string" ? session.lastActiveAt : nowIso,
  };
}

function isMissingSessionTimestamp(session: StoredGuardSession) {
  return typeof session.createdAt !== "string" || typeof session.lastActiveAt !== "string";
}

export function clearStoredGuardSession() {
  freshLogin = null;
  if (!isBrowser()) {
    return;
  }

  clearGuardSiteCaches();
  clearGuardEducationCache();
  removeStorageItem(window.localStorage, guardSessionStorageKey);
  removeStorageItem(window.sessionStorage, guardSessionStorageKey);
  notifyGuardSessionChanged();
}

export function readStoredGuardSession<T extends StoredGuardSession = StoredGuardSession>(options: { touch?: boolean } = {}) {
  if (!isBrowser()) {
    return null;
  }

  const now = getNow();
  const localSession = parseStoredSession(getStorageItem(window.localStorage, guardSessionStorageKey));
  const legacySession = localSession
    ? null
    : parseStoredSession(getStorageItem(window.sessionStorage, guardSessionStorageKey));
  const session = localSession ?? legacySession;

  if (!hasEmployeeId(session)) {
    if (session || getStorageItem(window.localStorage, guardSessionStorageKey) || getStorageItem(window.sessionStorage, guardSessionStorageKey)) {
      clearStoredGuardSession();
    }
    return null;
  }

  const needsTimestampPersist = isMissingSessionTimestamp(session);
  const sessionWithTimestamps = withSessionTimestamps(session, now);

  const shouldPersist = Boolean(legacySession) || options.touch || needsTimestampPersist;
  if (shouldPersist) {
    const nextSession = options.touch
      ? { ...sessionWithTimestamps, lastActiveAt: now.toISOString() }
      : sessionWithTimestamps;
    setStorageItem(window.localStorage, guardSessionStorageKey, JSON.stringify(nextSession));
    removeStorageItem(window.sessionStorage, guardSessionStorageKey);
    notifyGuardSessionChanged();
    return nextSession as T;
  }

  return sessionWithTimestamps as T;
}

export function readStoredGuardSessionSnapshot(options: { touch?: boolean } = {}) {
  const session = readStoredGuardSession(options);
  return session ? JSON.stringify(session) : null;
}

export function hasActiveStoredGuardSession(options: { touch?: boolean } = {}) {
  return readStoredGuardSession(options) !== null;
}

export function hasFreshGuardLogin() {
  if (!freshLogin || freshLogin.expiresAt <= Date.now()) return false;
  const session = readStoredGuardSession();
  return Boolean(session && freshLogin.employeeId === session.employee?.id
    && freshLogin.createdAt === session.createdAt);
}

export function consumeFreshGuardLogin() {
  freshLogin = null;
}

export function writeStoredGuardSession<T extends StoredGuardSession>(session: T, options: { newLogin?: boolean } = {}) {
  if (!isBrowser()) {
    return;
  }

  const nowIso = getNow().toISOString();
  const existing = readStoredGuardSession();
  const nextSession = {
    ...session,
    createdAt: !options.newLogin && typeof existing?.createdAt === "string" ? existing.createdAt : nowIso,
    lastActiveAt: nowIso,
  };

  if (options.newLogin || guardSiteSessionKey(existing) !== guardSiteSessionKey(nextSession)) clearGuardSiteCaches();
  if (options.newLogin || guardEducationSessionKey(existing) !== guardEducationSessionKey(nextSession)) clearGuardEducationCache();
  const saved = setStorageItem(window.localStorage, guardSessionStorageKey, JSON.stringify(nextSession));
  if (options.newLogin) {
    freshLogin = saved && hasEmployeeId(nextSession)
      ? { employeeId: nextSession.employee.id, createdAt: nextSession.createdAt, expiresAt: Date.now() + freshLoginTTL }
      : null;
  }
  removeStorageItem(window.sessionStorage, guardSessionStorageKey);
  notifyGuardSessionChanged();
}

export function touchStoredGuardSession() {
  return readStoredGuardSession({ touch: true });
}

export function subscribeToGuardSessionChange(onStoreChange: () => void) {
  if (!isBrowser()) {
    return () => {};
  }

  function handleStorage(event: StorageEvent) {
    if (event.key === guardSessionStorageKey) {
      onStoreChange();
    }
  }

  window.addEventListener("storage", handleStorage);
  window.addEventListener(guardSessionChangedEvent, onStoreChange);

  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(guardSessionChangedEvent, onStoreChange);
  };
}
