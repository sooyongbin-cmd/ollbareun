import { beforeEach,describe,expect,it,vi } from "vitest";
import { clearStoredGuardSession, readStoredGuardSession, writeStoredGuardSession } from "./guard-session-storage";
import { guardInspectionCacheKey, guardInspectionDate, guardSiteSessionKey, isSiteOptions, readGuardSiteCache, writeGuardSiteCache } from "./guard-site-cache";

const session = { employee: { id: "emp-1" }, worksite: { id: "work-1" } };
const options = [{ id: "site-1", name: "정문" }];

describe("worker display-only site cache scope", () => {
  beforeEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    writeStoredGuardSession(session, { newLogin: true });
  });

  it("keeps cache during touch and normal same-worksite session refresh", () => {
    const key = guardSiteSessionKey(readStoredGuardSession())!;
    writeGuardSiteCache("remarks", key, options);
    readStoredGuardSession({ touch: true });
    writeStoredGuardSession(session);
    expect(guardSiteSessionKey(readStoredGuardSession())).toBe(key);
    expect(readGuardSiteCache("remarks", key, isSiteOptions)).toEqual(options);
  });

  it.each([
    { employee: { id: "other" }, worksite: { id: "work-1" } },
    { employee: { id: "emp-1" }, worksite: { id: "other" } },
  ])("purges both caches on employee/worksite change", (changedSession) => {
    const original = readStoredGuardSession();
    const key = guardSiteSessionKey(original)!;
    const patrolKey = guardInspectionCacheKey(original)!;
    writeGuardSiteCache("remarks", key, options);
    writeGuardSiteCache("inspection", patrolKey, options);
    writeStoredGuardSession(changedSession);
    expect(readGuardSiteCache("remarks", key, isSiteOptions)).toBeNull();
    expect(readGuardSiteCache("inspection", patrolKey, isSiteOptions)).toBeNull();
  });

  it("purges both caches on logout and same-user login", () => {
    const original = readStoredGuardSession();
    const key = guardSiteSessionKey(original)!;
    const patrolKey = guardInspectionCacheKey(original)!;
    writeGuardSiteCache("remarks", key, options);
    writeGuardSiteCache("inspection", patrolKey, options);
    clearStoredGuardSession();
    expect(readGuardSiteCache("remarks", key, isSiteOptions)).toBeNull();
    expect(readGuardSiteCache("inspection", patrolKey, isSiteOptions)).toBeNull();
    writeStoredGuardSession(session);
    const next = guardSiteSessionKey(readStoredGuardSession())!;
    writeGuardSiteCache("remarks", next, options);
    writeStoredGuardSession(session, { newLogin: true });
    expect(readGuardSiteCache("remarks", next, isSiteOptions)).toBeNull();
  });

  it("invalidates the patrol date at actual Seoul midnight", () => {
    const original = readStoredGuardSession();
    const previous = new Date("2026-12-28T14:59:59.999Z");
    const next = new Date("2026-12-28T15:00:00.000Z");
    expect(guardInspectionDate(previous)).toBe("2026-12-28");
    expect(guardInspectionDate(next)).toBe("2026-12-29");
    const previousKey = guardInspectionCacheKey(original, previous)!;
    const nextKey = guardInspectionCacheKey(original, next)!;
    writeGuardSiteCache("inspection", previousKey, options);
    expect(readGuardSiteCache("inspection", nextKey, isSiteOptions)).toBeNull();
    expect(readGuardSiteCache("inspection", previousKey, isSiteOptions)).toBeNull();
  });
});
