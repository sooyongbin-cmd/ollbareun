import { beforeEach, describe, expect, it, vi } from "vitest";
import { guardAuthErrorStatus, requireGuardSessionEmployee } from "@/lib/guard-auth-session";
import { loadGuardSessionByEmployee } from "@/lib/phase1-data";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { GET } from "./route";

vi.mock("@/lib/guard-auth-session", () => ({
  requireGuardSessionEmployee: vi.fn(),
  guardAuthErrorStatus: vi.fn((error: { status?: number }, fallback: number) => error.status ?? fallback),
}));
vi.mock("@/lib/phase1-data", () => ({ loadGuardSessionByEmployee: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdmin: vi.fn() }));

const employee = { id: "employee-1", role: "경비원" };
const session = { assignment: { id: "assignment-1" }, worksite: { id: "work-1" } };
const rows = [
  { id: "site-3", name: "다", sort_order: null },
  { id: "site-2", name: "나", sort_order: 1 },
  { id: "site-1", name: "가", sort_order: 1 },
  { id: "site-4", name: "라", sort_order: 0 },
];

const order = vi.fn();
const eq = vi.fn(() => ({ order }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));

function request(worksiteId?: string) {
  return new Request(`http://localhost/api/guard/special-remarks/sites${worksiteId ? `?worksiteId=${worksiteId}` : ""}`);
}

describe("GET /api/guard/special-remarks/sites", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireGuardSessionEmployee).mockResolvedValue(employee as never);
    vi.mocked(loadGuardSessionByEmployee).mockResolvedValue(session as never);
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as never);
    order.mockResolvedValue({ data: [...rows], error: null });
  });

  it.each(["경비원", "미화원"])("selects minimal options for the session worksite (%s)", async (role) => {
    vi.mocked(requireGuardSessionEmployee).mockResolvedValue({ ...employee, role } as never);

    const response = await GET(request("work-1"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(loadGuardSessionByEmployee).toHaveBeenCalledWith({ ...employee, role });
    expect(from).toHaveBeenCalledExactlyOnceWith("inspection_sites");
    expect(select).toHaveBeenCalledWith("id,name,sort_order");
    expect(eq).toHaveBeenCalledWith("worksite_id", "work-1");
    expect(order).toHaveBeenCalledWith("created_at", { ascending: false });
    await expect(response.json()).resolves.toEqual({
      sites: [
        { id: "site-4", name: "라" },
        { id: "site-2", name: "나" },
        { id: "site-1", name: "가" },
        { id: "site-3", name: "다" },
      ],
    });
  });

  it("uses the authoritative worksite even when no client site is specified", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(eq).toHaveBeenCalledWith("worksite_id", "work-1");
  });

  it("rejects a different requested worksite", async () => {
    expect((await GET(request("work-2"))).status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects workers with no assignment or selected worksite", async () => {
    vi.mocked(loadGuardSessionByEmployee).mockResolvedValue({ ...session, assignment: null } as never);
    expect((await GET(request())).status).toBe(403);
    vi.mocked(loadGuardSessionByEmployee).mockResolvedValue({ ...session, worksite: null } as never);
    expect((await GET(request())).status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });

  it("does not expose sites to other roles", async () => {
    vi.mocked(requireGuardSessionEmployee).mockResolvedValue({ ...employee, role: "관리자" } as never);
    expect((await GET(request())).status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });

  it.each([401, 403])("returns auth errors without querying sites (%s)", async (status) => {
    vi.mocked(requireGuardSessionEmployee).mockRejectedValue(Object.assign(new Error("인증 오류"), { status }));
    expect((await GET(request())).status).toBe(status);
    expect(guardAuthErrorStatus).toHaveBeenCalled();
    expect(loadGuardSessionByEmployee).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("does not conceal query errors as an empty list", async () => {
    order.mockResolvedValue({ data: null, error: { message: "DB 오류" } });
    const response = await GET(request());
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "DB 오류" });
  });

  it("returns an empty list for a valid worksite with no sites", async () => {
    order.mockResolvedValue({ data: [], error: null });
    const response = await GET(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ sites: [] });
  });
});
