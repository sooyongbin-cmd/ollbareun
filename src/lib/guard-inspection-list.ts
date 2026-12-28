import type { SupabaseClient } from "@supabase/supabase-js";
import { compareInspectionSites, type InspectionLogRow, type InspectionSiteRow } from "./inspection";
import { getSupabaseAdmin } from "./supabase-admin";

export type GuardInspectionList = {
  sites: Pick<InspectionSiteRow, "id" | "worksite_id" | "sort_order" | "name">[];
  logs: Pick<InspectionLogRow, "inspection_site_id" | "inspected_at">[];
};

/** The duplicate-tag rule and existing worker view use the actual Seoul tag date,
 * not the scheduled work_date (including overnight shifts). */
export function getGuardInspectionDayRange(now = new Date()) {
  const date = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const start = new Date(`${date}T00:00:00+09:00`);
  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

const PAGE_SIZE = 500;

async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const all: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await read(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    all.push(...page);
    if (page.length < PAGE_SIZE) return all;
  }
}

/** Called only after validating the worker and their current assignment. */
export async function loadGuardInspectionList(
  employeeId: string,
  worksiteId: string,
  supabase: SupabaseClient = getSupabaseAdmin(),
  now = new Date(),
): Promise<GuardInspectionList> {
  const { start, end } = getGuardInspectionDayRange(now);
  const [sites, logs] = await Promise.all([
    readAll<GuardInspectionList["sites"][number]>((from, to) => supabase
      .from("inspection_sites")
      .select("id,worksite_id,sort_order,name")
      .eq("worksite_id", worksiteId)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)),
    readAll<GuardInspectionList["logs"][number]>((from, to) => supabase
      .from("inspection_logs")
      .select("inspection_site_id,inspected_at")
      .eq("worksite_id", worksiteId)
      .eq("employee_id", employeeId)
      .gte("inspected_at", start)
      .lt("inspected_at", end)
      .order("inspected_at", { ascending: false })
      .order("id")
      .range(from, to)),
  ]);
  return { sites: sites.sort(compareInspectionSites), logs };
}
