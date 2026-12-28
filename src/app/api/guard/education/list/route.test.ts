import { beforeEach, describe, expect, it, vi } from "vitest";
import { guardEducationListForWorkDate } from "@/lib/education-completions";
import { requireGuardEmployee } from "@/lib/guard-auth-session";
import { GET } from "./route";

vi.mock("@/lib/education-completions", () => ({ guardEducationListForWorkDate: vi.fn() }));
vi.mock("@/lib/guard-auth-session", () => ({
  requireGuardEmployee: vi.fn(),
  guardAuthErrorStatus: (error: Error & { status?: number }) => error.status ?? 500,
}));

describe("guard education list route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireGuardEmployee).mockResolvedValue({ id: "employee-1", name: "홍길동", role: "경비원", is_retired: false });
  });

  it("ignores a claimed employee ID and returns one list for the authenticated worker", async () => {
    vi.mocked(guardEducationListForWorkDate).mockResolvedValue({ resources: [], completions: [] });
    const response = await GET(new Request("http://localhost/api/guard/education/list?workDate=2026-12-20&employeeId=another"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(guardEducationListForWorkDate).toHaveBeenCalledWith("employee-1", "2026-12-20");
    await expect(response.json()).resolves.toEqual({ resources: [], completions: [] });
  });

  it("does not query education records when session access fails", async () => {
    vi.mocked(requireGuardEmployee).mockRejectedValue(Object.assign(new Error("인증 만료"), { status: 401 }));
    const response = await GET(new Request("http://localhost/api/guard/education/list?workDate=2026-12-20"));
    expect(response.status).toBe(401);
    expect(guardEducationListForWorkDate).not.toHaveBeenCalled();
  });
});
