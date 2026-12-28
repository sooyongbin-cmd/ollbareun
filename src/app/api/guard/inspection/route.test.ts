import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireGuardSessionEmployee } from "@/lib/guard-auth-session";
import { loadGuardInspectionList } from "@/lib/guard-inspection-list";
import { loadGuardSessionByEmployee } from "@/lib/phase1-data";
import { GET } from "./route";

vi.mock("@/lib/guard-auth-session", () => ({
  requireGuardSessionEmployee: vi.fn(),
  guardAuthErrorStatus: (error: { status?: number }, fallback: number) => error?.status ?? fallback,
}));
vi.mock("@/lib/guard-inspection-list", () => ({ loadGuardInspectionList: vi.fn() }));
vi.mock("@/lib/phase1-data", () => ({ loadGuardSessionByEmployee: vi.fn() }));

const request = (query = "") => new Request(`https://example.test/api/guard/inspection${query}`);
const employee = { id: "emp-1", name: "근무자", role: "경비원", is_retired: false };
const overnightSession = {
  employee,
  assignment: { id: "assignment-1", worksite_id: "work-1", start_date: "2026-12-26", end_date: "2026-12-27" },
  worksite: { id: "work-1" },
  attendance: { work_date: "2026-12-27" },
};

describe("worker-only inspection list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireGuardSessionEmployee).mockResolvedValue(employee as never);
    vi.mocked(loadGuardSessionByEmployee).mockResolvedValue(overnightSession as never);
    vi.mocked(loadGuardInspectionList).mockResolvedValue({
      sites: [{ id: "site-1", worksite_id: "work-1", name: "정문", sort_order: 1 }],
      logs: [{ inspection_site_id: "site-1", inspected_at: "2026-12-28T01:00:00+09:00" }],
    });
  });

  it.each(["경비원", "미화원"])("uses the authenticated %s and selected overnight assignment, not caller identity", async (role) => {
    const active = { ...employee, role };
    vi.mocked(requireGuardSessionEmployee).mockResolvedValue(active as never);
    const response = await GET(request("?worksiteId=work-1&employeeId=someone-else&workDate=2000-01-01"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(requireGuardSessionEmployee).toHaveBeenCalledTimes(1);
    expect(loadGuardSessionByEmployee).toHaveBeenCalledExactlyOnceWith(active);
    expect(loadGuardInspectionList).toHaveBeenCalledExactlyOnceWith("emp-1", "work-1");
    expect(await response.json()).toEqual({
      sites: [{ id: "site-1", worksite_id: "work-1", name: "정문", sort_order: 1 }],
      logs: [{ inspection_site_id: "site-1", inspected_at: "2026-12-28T01:00:00+09:00" }],
    });
  });

  it("denies a worksite outside the verified assignment", async () => {
    expect((await GET(request("?worksiteId=work-2"))).status).toBe(403);
    expect(loadGuardInspectionList).not.toHaveBeenCalled();
  });

  it("denies missing assignments and unpermitted roles", async () => {
    vi.mocked(loadGuardSessionByEmployee).mockResolvedValue({ ...overnightSession, assignment: null } as never);
    expect((await GET(request())).status).toBe(403);
    vi.mocked(requireGuardSessionEmployee).mockResolvedValue({ ...employee, role: "기타" } as never);
    expect((await GET(request())).status).toBe(403);
    expect(loadGuardInspectionList).not.toHaveBeenCalled();
  });

  it.each([401, 403])("preserves authentication failure %s without querying inspection records", async (status) => {
    vi.mocked(requireGuardSessionEmployee).mockRejectedValue(Object.assign(new Error("인증 오류"), { status }));
    expect((await GET(request())).status).toBe(status);
    expect(loadGuardSessionByEmployee).not.toHaveBeenCalled();
    expect(loadGuardInspectionList).not.toHaveBeenCalled();
  });
});
