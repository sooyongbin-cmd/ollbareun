import { educationTypes, isEducationResourceForDate, type EducationType } from "@/lib/education-periods";

const cacheKey = "ollbareun.guard.education-cache.v1";
type Session = { employee?: { id?: unknown } | null; createdAt?: unknown };

export type EducationResourceRow = {
  id: string;
  title: string;
  youtube_link: string;
  created_at: string;
  education_type: EducationType;
  startdate: string;
  enddate: string;
};

export type EducationDisplaySnapshot = {
  resources: EducationResourceRow[];
  completedResourceIds: string[];
};

export function guardEducationSessionKey(session: Session | null | undefined) {
  const employee = session?.employee?.id;
  const created = session?.createdAt;
  if (typeof employee !== "string" || !employee || typeof created !== "string" || !created) return null;
  return JSON.stringify([employee, created]);
}

export function guardEducationCacheKey(session: Session | null | undefined, workDate: string) {
  const scope = guardEducationSessionKey(session);
  return scope ? JSON.stringify([...JSON.parse(scope), workDate]) : null;
}

function validSnapshot(value: unknown, workDate: string): value is EducationDisplaySnapshot {
  if (!value || typeof value !== "object") return false;
  const { resources, completedResourceIds } = value as Partial<EducationDisplaySnapshot>;
  return Array.isArray(resources) && resources.every((resource) => resource
    && typeof resource.id === "string" && typeof resource.title === "string"
    && typeof resource.youtube_link === "string" && typeof resource.startdate === "string"
    && typeof resource.enddate === "string" && educationTypes.includes(resource.education_type)
    && isEducationResourceForDate(resource, workDate))
    && Array.isArray(completedResourceIds)
    && completedResourceIds.every((id) => typeof id === "string" && resources.some((resource) => resource.id === id));
}

export function clearGuardEducationCache(expectedKey?: string) {
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (expectedKey !== undefined && raw) {
      try { if (JSON.parse(raw)?.key !== expectedKey) return; } catch { /* remove invalid entry */ }
    }
    window.localStorage.removeItem(cacheKey);
  } catch { /* Restricted storage must not break the screen. */ }
}

export function readGuardEducationCache(key: string, workDate: string) {
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (entry?.key === key && validSnapshot(entry.data, workDate)) return entry.data;
    clearGuardEducationCache();
  } catch { clearGuardEducationCache(); }
  return null;
}

export function writeGuardEducationCache(key: string, data: EducationDisplaySnapshot) {
  try {
    window.localStorage.setItem(cacheKey, JSON.stringify({ key, savedAt: new Date().toISOString(), data }));
  } catch { /* The server remains authoritative if storage is unavailable. */ }
}
