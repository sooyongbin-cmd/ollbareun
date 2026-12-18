import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { loadMonthlyEducationAttendance } from "./safety-education-attendance";

vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdmin: vi.fn() }));

describe("monthly daily education attendance", () => {
  beforeEach(() => vi.clearAllMocks());

  it("counts period-valid completions from earlier months while preserving daily attendance details", async () => {
    const summaryAttendance = [
      { employee_id: "employee-1", work_date: "2026-09-03", employees: { name: "홍길동" } },
      { employee_id: "employee-2", work_date: "2026-09-03", employees: { name: "김철수" } },
    ];
    const detailAttendance = [
      { employee_id: "employee-1", work_date: "2026-09-03", work_intime: "2026-09-03T00:00:00Z", employees: { name: "홍길동" } },
      { employee_id: "employee-1", work_date: "2026-09-04", work_intime: "2026-09-04T00:00:00Z", employees: { name: "홍길동" } },
      { employee_id: "employee-2", work_date: "2026-09-03", work_intime: "2026-09-03T00:00:00Z", employees: { name: "김철수" } },
      { employee_id: "employee-3", work_date: "2026-09-05", work_intime: null, employees: { name: "박길동" } },
    ];
    const dailyCompletions = [
      { employee_id: "employee-1", title: "일일1", work_date: "2026-09-03", education_type: "일일", completed_at: "2026-09-03T01:15:00Z" },
      { employee_id: "employee-1", title: "일일3", work_date: "2026-09-03", education_type: "일일", completed_at: "2026-09-03T00:30:00Z" },
      { employee_id: "employee-1", title: "일일1", work_date: "2026-09-03", education_type: "일일", completed_at: "2026-09-03T01:00:00Z" },
      { employee_id: "employee-2", work_date: "2026-09-03", education_type: "일일", completed_at: null },
    ];
    const resources = [
      { id: "d3", title: "일일3", education_type: "일일", startdate: "2026-09-03", enddate: "2026-09-03" },
      { id: "d1", title: "일일1", education_type: "일일", startdate: "2026-09-03", enddate: "2026-09-03" },
      { id: "d2", title: "일일2", education_type: "일일", startdate: "2026-09-04", enddate: "2026-09-30" },
      { id: "q", title: "분기교재", education_type: "분기", startdate: "2026-07-01", enddate: "2026-09-30" },
      { id: "o1", title: "기타1", education_type: "기타", startdate: "2025-01-01", enddate: "2026-12-31" },
      { id: "o2", title: "기타2", education_type: "기타", startdate: "2026-02-01", enddate: "2026-09-30" },
      { id: "half", title: "반기", education_type: "반기", startdate: "2026-07-01", enddate: "2026-12-31" },
      { id: "month", title: "월간", education_type: "월간", startdate: "2026-08-01", enddate: "2026-09-30" },
    ];
    const periodCompletions = [
      { employee_id: "employee-1", title: "기타1", work_date: "2026-09-01", education_type: "기타", completed_at: "2026-09-01T03:00:00Z" },
      { employee_id: "employee-1", title: "무관한 교재", work_date: "2026-09-30", education_type: "기타", completed_at: "2026-09-30T03:00:00Z" },
      { employee_id: "employee-1", title: "분기교재", work_date: "2026-07-15", education_type: "분기", completed_at: "2026-07-15T00:02:00Z" },
      { employee_id: "employee-1", title: "기타1", work_date: "2026-09-01", education_type: "기타", completed_at: "2026-09-01T00:03:00Z" },
      { employee_id: "employee-1", title: "기타1", work_date: "2026-09-01", education_type: "기타", completed_at: "2026-09-01T00:03:00Z" },
      { employee_id: "employee-1", title: "기타2", work_date: "2026-02-02", education_type: "기타", completed_at: "2026-02-02T00:04:00Z" },
      { employee_id: "employee-1", title: "반기", work_date: "2026-08-02", education_type: "반기", completed_at: "2026-08-02T00:04:00Z" },
      { employee_id: "employee-1", title: "월간", work_date: "2026-08-02", education_type: "월간", completed_at: "2026-08-02T00:04:00Z" },
      { employee_id: "employee-2", title: "분기교재", work_date: "2026-06-30", education_type: "분기", completed_at: "2026-06-30T00:04:00Z" },
      { employee_id: "employee-2", title: "반기", work_date: "2026-06-30", education_type: "반기", completed_at: "2026-06-30T00:04:00Z" },
      { employee_id: "employee-2", title: "기타1", work_date: "2025-12-31", education_type: "기타", completed_at: "2025-12-31T00:04:00Z" },
      { employee_id: "employee-2", title: "기타2", work_date: "2026-01-05", education_type: "기타", completed_at: "2026-01-05T00:04:00Z" },
      { employee_id: "employee-2", title: "기타2", work_date: "2026-10-01", education_type: "기타", completed_at: "2026-10-01T00:04:00Z" },
    ];
    const queries: { table: string; filters: [string, ...unknown[]][] }[] = [];
    vi.mocked(getSupabaseAdmin).mockReturnValue({
      from: vi.fn((table: string) => {
        const query = { table, filters: [] as [string, ...unknown[]][] };
        queries.push(query);
        const builder: Record<string, unknown> = {};
        for (const method of ["select", "not", "or", "gte", "gt", "lte", "lt", "eq", "in", "order"]) {
          builder[method] = (...args: unknown[]) => {
            query.filters.push([method, ...args]);
            return builder;
          };
        }
        builder.range = async (from: number, to: number) => {
          const isMonthlySummaryAttendance = table === "work_record"
            && query.filters.some(([method]) => method === "or");
          const isMonthlyDetailAttendance = table === "work_record" && !isMonthlySummaryAttendance;
          const isDailyCompletion = table === "education_completions"
            && query.filters.some(([method, column, value]) => method === "eq" && column === "education_type" && value === "일일");
          const isPeriodCompletion = table === "education_completions"
            && query.filters.some(([method, column]) => method === "gte" && column === "work_date");
          const rows = isMonthlySummaryAttendance ? summaryAttendance
            : isMonthlyDetailAttendance
            ? detailAttendance.filter((record) => !query.filters.some(([method, column, operator, value]) =>
              method === "not" && column === "work_intime" && operator === "is" && value === null)
              || record.work_intime !== null)
            : isDailyCompletion ? dailyCompletions
              : isPeriodCompletion ? periodCompletions : table === "education_resources" ? resources : [];
          const filteredRows = isPeriodCompletion ? (rows as typeof periodCompletions).filter((row) =>
            query.filters.every(([method, column, value]) => {
              if (column !== "work_date") return true;
              if (method === "gte") return row.work_date >= String(value);
              if (method === "lt") return row.work_date < String(value);
              return true;
            })) : rows;
          return { data: filteredRows.slice(from, to + 1), error: null };
        };
        return builder;
      }),
    } as never);

    const result = await loadMonthlyEducationAttendance("2026-09");

    expect(result.detailRows).toHaveLength(3);
    expect(result.detailRows.map((row) => [row.employeeName, row.workDate])).toEqual([
      ["김철수", "2026-09-03"],
      ["홍길동", "2026-09-03"],
      ["홍길동", "2026-09-04"],
    ]);
    expect(result.detailRows.find((row) => row.employeeId === "employee-1" && row.workDate === "2026-09-03")?.daily).toBe(true);
    expect(result.detailRows.find((row) => row.employeeId === "employee-1" && row.workDate === "2026-09-04")?.daily).toBe(false);
    expect(result.detailRows.find((row) => row.employeeId === "employee-2" && row.workDate === "2026-09-03")?.daily).toBe(false);
    expect(result.detailRows.find((row) => row.employeeId === "employee-1" && row.workDate === "2026-09-03")?.dailyCompletedAt).toBe("2026-09-03T01:15:00Z");
    expect(result.detailRows.find((row) => row.employeeId === "employee-1" && row.workDate === "2026-09-04")?.dailyCompletedAt).toBeNull();
    expect(result.resourceCounts).toEqual({ daily: 3, monthly: 1, quarterly: 1, semiannual: 1, other: 2 });
    expect(result.summaryRows.find((row) => row.employeeId === "employee-1")).toMatchObject({ monthly: 0, quarterly: 1, semiannual: 1, other: 2 });
    expect(result.summaryRows.find((row) => row.employeeId === "employee-2")).toMatchObject({ quarterly: 0, semiannual: 0, other: 0 });

    expect(result.summaryRows.find((row) => row.employeeId === "employee-1")?.completedAt).toEqual({
      monthly: null, quarterly: "2026-07-15T00:02:00Z", semiannual: "2026-08-02T00:04:00Z", other: "2026-09-01T03:00:00Z",
    });
    expect(result.summaryRows.find((row) => row.employeeId === "employee-2")?.completedAt).toEqual({
      monthly: null, quarterly: null, semiannual: null, other: null,
    });

    const detailQuery = queries.find(({ table, filters }) => table === "work_record"
      && filters.some(([method]) => method === "gte"));
    expect(detailQuery?.filters).toContainEqual(["gte", "work_date", "2026-09-01"]);
    expect(detailQuery?.filters).toContainEqual(["lt", "work_date", "2026-10-01"]);
    expect(detailQuery?.filters).toContainEqual(["not", "work_intime", "is", null]);
    expect(detailQuery?.filters.some(([method]) => method === "or")).toBe(false);

    const completionQuery = queries.find(({ table, filters }) => table === "education_completions"
      && filters.some(([method, column, value]) => method === "eq" && column === "education_type" && value === "일일"));
    expect(completionQuery?.filters).toContainEqual(["in", "employee_id", ["employee-1", "employee-2"]]);
    expect(completionQuery?.filters).toContainEqual(["in", "work_date", ["2026-09-03", "2026-09-04"]]);
    expect(result.dailySubjects).toEqual([{ id: "d3", title: "일일3" }, { id: "d1", title: "일일1" }, { id: "d2", title: "일일2" }]);
    expect(result.detailRows.find((row) => row.employeeId === "employee-1" && row.workDate === "2026-09-03")?.subjects).toEqual([
      { resourceId: "d3", isCompleted: true, completedAt: "2026-09-03T00:30:00Z" },
      { resourceId: "d1", isCompleted: true, completedAt: "2026-09-03T01:15:00Z" },
      { resourceId: "d2", isCompleted: null, completedAt: null },
    ]);

    const periodQuery = queries.find(({ table, filters }) => table === "education_completions"
      && filters.some(([method, column]) => method === "gte" && column === "work_date"));
    expect(periodQuery?.filters).toContainEqual(["gte", "work_date", "2026-01-01"]);
    expect(periodQuery?.filters).toContainEqual(["lt", "work_date", "2026-10-01"]);
    const resourceQuery = queries.find(({ table }) => table === "education_resources");
    expect(resourceQuery?.filters).toContainEqual(["lt", "startdate", "2026-10-01"]);
    expect(resourceQuery?.filters).toContainEqual(["gte", "enddate", "2026-09-01"]);
  });
});
