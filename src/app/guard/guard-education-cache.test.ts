import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearStoredGuardSession, readStoredGuardSession, writeStoredGuardSession } from "./guard-session-storage";
import { guardEducationCacheKey, readGuardEducationCache, writeGuardEducationCache, type EducationDisplaySnapshot } from "./guard-education-cache";

const session = { employee: { id: "employee-1" } };
const date = "2026-12-28";
const snapshot: EducationDisplaySnapshot = { resources: [{ id: "r1", title: "월간 안전교육", youtube_link: "https://youtu.be/one", created_at: "", education_type: "monthly", startdate: "2026-12-01", enddate: "2026-12-31" }], completedResourceIds: ["r1"] };
describe("guard education display cache", () => {
  beforeEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    writeStoredGuardSession(session, { newLogin: true });
  });

  it("scopes a snapshot to employee, session identity and work date", () => {
    const original = readStoredGuardSession();
    const key = guardEducationCacheKey(original, date)!;
    writeGuardEducationCache(key, snapshot);
    expect(readGuardEducationCache(key, date)).toEqual(snapshot);
    const next = guardEducationCacheKey(original, "2026-12-29")!;
    expect(readGuardEducationCache(next, "2026-12-29")).toBeNull();
    expect(readGuardEducationCache(key, date)).toBeNull();
  });

  it("preserves normal same-identity session refresh but clears at employee change, logout and new login", () => {
    let key = guardEducationCacheKey(readStoredGuardSession(), date)!;
    writeGuardEducationCache(key, snapshot);
    writeStoredGuardSession(session);
    expect(readGuardEducationCache(key, date)).toEqual(snapshot);
    writeStoredGuardSession({ employee: { id: "employee-2" } });
    expect(readGuardEducationCache(key, date)).toBeNull();
    key = guardEducationCacheKey(readStoredGuardSession(), date)!;
    writeGuardEducationCache(key, snapshot);
    clearStoredGuardSession();
    expect(readGuardEducationCache(key, date)).toBeNull();
    writeStoredGuardSession(session, { newLogin: true });
    key = guardEducationCacheKey(readStoredGuardSession(), date)!;
    writeGuardEducationCache(key, snapshot);
    writeStoredGuardSession(session, { newLogin: true });
    expect(readGuardEducationCache(key, date)).toBeNull();
  });
});
