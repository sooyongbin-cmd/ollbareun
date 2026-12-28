import { describe, expect, it, vi } from "vitest";
import { getGuardInspectionDayRange, loadGuardInspectionList } from "./guard-inspection-list";

function queryWith<T>(data: T[]) {
  return {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

describe("guard inspection list query", () => {
  it.each([
    ["2026-12-27T14:59:59.999Z", "2026-12-26T15:00:00.000Z", "2026-12-27T15:00:00.000Z"],
    ["2026-12-27T15:00:00.000Z", "2026-12-27T15:00:00.000Z", "2026-12-28T15:00:00.000Z"],
    ["2026-12-31T15:00:00.000Z", "2026-12-31T15:00:00.000Z", "2027-01-01T15:00:00.000Z"],
  ])("uses actual Seoul day at %s", (now, start, end) => {
    expect(getGuardInspectionDayRange(new Date(now))).toEqual({ start, end });
  });

  it("starts both scoped reads in parallel, only selects UI fields, and keeps checkpoint order", async () => {
    const first = { id: "site-1", worksite_id: "work-1", sort_order: 1, name: "정문" };
    const second = { id: "site-2", worksite_id: "work-1", sort_order: 2, name: "후문" };
    const siteQuery = queryWith([second, first]);
    const log = { inspection_site_id: "site-1", inspected_at: "2026-12-27T15:00:00.000Z" };
    const logQuery = queryWith([log]);
    let finishSites!: (result: { data: (typeof first)[]; error: null }) => void;
    siteQuery.range.mockImplementationOnce(() => new Promise((resolve) => { finishSites = resolve; }));
    const supabase = { from: vi.fn((table: string) => {
      if (table === "inspection_sites") return siteQuery;
      if (table === "inspection_logs") return logQuery;
      throw new Error(`Unexpected table: ${table}`);
    }) };
    const pending = loadGuardInspectionList("emp-1", "work-1", supabase as never, new Date("2026-12-27T16:00:00Z"));
    expect(siteQuery.range).toHaveBeenCalledWith(0, 499);
    expect(logQuery.range).toHaveBeenCalledWith(0, 499);
    expect(siteQuery.select).toHaveBeenCalledExactlyOnceWith("id,worksite_id,sort_order,name");
    expect(siteQuery.eq).toHaveBeenCalledExactlyOnceWith("worksite_id", "work-1");
    expect(logQuery.select).toHaveBeenCalledExactlyOnceWith("inspection_site_id,inspected_at");
    expect(logQuery.eq.mock.calls).toEqual([["worksite_id", "work-1"], ["employee_id", "emp-1"]]);
    expect(logQuery.gte).toHaveBeenCalledExactlyOnceWith("inspected_at", "2026-12-27T15:00:00.000Z");
    expect(logQuery.lt).toHaveBeenCalledExactlyOnceWith("inspected_at", "2026-12-28T15:00:00.000Z");
    finishSites({ data: [second, first], error: null });
    await expect(pending).resolves.toEqual({ sites: [first, second], logs: [log] });
    expect(supabase.from.mock.calls).toEqual([["inspection_sites"], ["inspection_logs"]]);
  });

  it("paginates without silently truncating a large worksite result", async () => {
    const records = Array.from({ length: 501 }, (_, i) => ({
      id: `site-${i}`, name: String(i), worksite_id: "work-1", sort_order: i,
    }));
    const siteQuery = queryWith(records.slice(0, 500));
    siteQuery.range.mockResolvedValueOnce({ data: records.slice(0, 500), error: null })
      .mockResolvedValueOnce({ data: records.slice(500), error: null });
    const logQuery = queryWith([]);
    const supabase = { from: vi.fn((table) => table === "inspection_sites" ? siteQuery : logQuery) };
    const result = await loadGuardInspectionList("emp-1", "work-1", supabase as never);
    expect(siteQuery.range.mock.calls).toEqual([[0, 499], [500, 999]]);
    expect(result.sites).toHaveLength(501);
  });
});
