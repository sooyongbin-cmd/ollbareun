import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  GuardAuthenticationError,
  GuardAuthorizationError,
  createGuardAuthSession,
  cleanupExpiredGuardAuthSessions,
  renewGuardAuthSessionAfterClockIn,
  requireGuardEmployee,
  requireGuardSessionEmployee,
  revokeGuardAuthSession,
} from "./guard-auth-session";

vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdmin: vi.fn() }));

describe("server guard sessions", () => {
  const insert = vi.fn();
  const update = vi.fn();
  const select = vi.fn();
  const eq = vi.fn();
  const is = vi.fn();
  const gt = vi.fn();
  const maybeSingle = vi.fn();
  const or = vi.fn();
  const from = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    from.mockImplementation((table: string) => ({
      insert,
      delete: () => ({ or }),
      select: (fields: string) => {
        select(fields);
        return { eq: (...args: unknown[]) => {
          eq(...args);
          if (table === "employees") return { maybeSingle };
          return { is: (...isArgs: unknown[]) => {
            is(...isArgs);
            return { gt: (...gtArgs: unknown[]) => { gt(...gtArgs); return { maybeSingle }; } };
          } };
        } };
      },
      update: (payload: unknown) => { update(payload); return { eq: (...args: unknown[]) => { eq(...args); return { is }; } }; },
      table,
    }));
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as never);
    or.mockResolvedValue({ error: null });
    insert.mockResolvedValue({ error: null });
    is.mockResolvedValue({ error: null });
  });

  it("stores only a token hash and returns a secure HttpOnly cookie", async () => {
    const result = await createGuardAuthSession("employee-1");

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      employee_id: "employee-1",
      token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      expires_at: expect.any(String),
    }));
    expect(result.setCookie).toContain("HttpOnly");
    expect(result.setCookie).toContain("SameSite=Lax");
    expect(result.setCookie).toContain(result.token);
    expect(insert.mock.calls[0]?.[0].token_hash).not.toBe(result.token);
    expect(or).not.toHaveBeenCalled();
  });

  it("cleans only expired or revoked sessions in a separate operation", async () => {
    await cleanupExpiredGuardAuthSessions();
    expect(or).toHaveBeenCalledWith(expect.stringMatching(/^expires_at\.lte\..*,revoked_at\.not\.is\.null$/));
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects missing and mismatched identities", async () => {
    await expect(requireGuardEmployee(new Request("https://example.test/api"))).rejects.toBeInstanceOf(GuardAuthenticationError);
    maybeSingle.mockResolvedValueOnce({ data: { employee_id: "employee-1" }, error: null });
    await expect(requireGuardEmployee(
      new Request("https://example.test/api", { headers: { Cookie: "ollbareun_guard_session=token" } }),
      "employee-2",
    )).rejects.toBeInstanceOf(GuardAuthorizationError);
  });

  it("binds a valid cookie to its active employee", async () => {
    maybeSingle
      .mockResolvedValueOnce({ data: { employee_id: "employee-1" }, error: null })
      .mockResolvedValueOnce({ data: { id: "employee-1", name: "홍길동", role: "경비원", is_retired: false }, error: null });

    await expect(requireGuardEmployee(
      new Request("https://example.test/api", { headers: { Cookie: "ollbareun_guard_session=token" } }),
      "employee-1",
    )).resolves.toMatchObject({ id: "employee-1", role: "경비원" });
    expect(eq).toHaveBeenCalledWith("token_hash", expect.stringMatching(/^[0-9a-f]{64}$/));
    expect(select).toHaveBeenCalledWith("id,name,role,is_retired");
  });

  it("loads the full active employee row once for refreshing the session", async () => {
    const employee = { id: "employee-1", name: "홍길동", role: "경비원", is_retired: false, work_style: "1" };
    maybeSingle
      .mockResolvedValueOnce({ data: { employee_id: employee.id }, error: null })
      .mockResolvedValueOnce({ data: employee, error: null });
    await expect(requireGuardSessionEmployee(
      new Request("https://example.test/api", { headers: { Cookie: "ollbareun_guard_session=token" } }),
    )).resolves.toEqual(employee);
    expect(select).toHaveBeenCalledWith("*");
    expect(from.mock.calls.filter(([table]) => table === "employees")).toHaveLength(1);
  });

  it("rejects retired profiles when refreshing the full session", async () => {
    maybeSingle
      .mockResolvedValueOnce({ data: { employee_id: "employee-1" }, error: null })
      .mockResolvedValueOnce({ data: { id: "employee-1", is_retired: true }, error: null });
    await expect(requireGuardSessionEmployee(
      new Request("https://example.test/api", { headers: { Cookie: "ollbareun_guard_session=token" } }),
    )).rejects.toBeInstanceOf(GuardAuthorizationError);
  });

  function mockRenewal(result: { data: { id: string } | null; error: { message: string } | null }) {
    const query = {
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      abortSignal: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue(result),
    };
    const renewUpdate = vi.fn().mockReturnValue(query);
    from.mockReturnValueOnce({ update: renewUpdate });
    return { query, renewUpdate };
  }

  const cookieRequest = () => new Request("https://example.test/api/attendance/clock-in", {
    headers: { Cookie: "ollbareun_guard_session=token" },
  });

  it("renews only the current active employee session for 30 days and returns the same secure cookie", async () => {
    const now = new Date("2026-12-29T00:00:00Z").getTime();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    const { query, renewUpdate } = mockRenewal({ data: { id: "session-1" }, error: null });
    try {
      const result = await renewGuardAuthSessionAfterClockIn(cookieRequest(), "employee-1");
      expect(from).toHaveBeenCalledWith("guard_auth_sessions");
      expect(renewUpdate).toHaveBeenCalledWith({ expires_at: "2027-01-28T00:00:00.000Z" });
      expect(query.eq).toHaveBeenCalledWith("token_hash", createHash("sha256").update("token").digest("hex"));
      expect(query.eq).toHaveBeenCalledWith("employee_id", "employee-1");
      expect(query.is).toHaveBeenCalledWith("revoked_at", null);
      expect(query.gt).toHaveBeenCalledWith("expires_at", "2026-12-29T00:00:00.000Z");
      expect(query.select).toHaveBeenCalledWith("id");
      expect(result).toContain("ollbareun_guard_session=token");
      expect(result).toContain("Max-Age=2592000");
      expect(result).toContain("HttpOnly");
      expect(result).toContain("SameSite=Lax");
    } finally {
      spy.mockRestore();
    }
  });

  it("never returns a refreshed cookie when an expired, revoked or mismatched session matches no rows", async () => {
    const { query } = mockRenewal({ data: null, error: null });
    await expect(renewGuardAuthSessionAfterClockIn(cookieRequest(), "employee-1")).resolves.toBeNull();
    expect(query.is).toHaveBeenCalledWith("revoked_at", null);
    expect(query.gt).toHaveBeenCalledWith("expires_at", expect.any(String));
    expect(query.eq).toHaveBeenCalledWith("employee_id", "employee-1");
  });

  it("does not update anything without a session cookie", async () => {
    await expect(renewGuardAuthSessionAfterClockIn(new Request("https://example.test/api"), "employee-1")).resolves.toBeNull();
    expect(getSupabaseAdmin).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("reports a database renewal error without returning a cookie", async () => {
    mockRenewal({ data: null, error: { message: "database unavailable" } });
    await expect(renewGuardAuthSessionAfterClockIn(cookieRequest(), "employee-1")).rejects.toThrow("근무자 세션 유효기간을 갱신하지 못했습니다.");
  });

  it("rejects an already expired or revoked session at authentication", async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(requireGuardEmployee(cookieRequest(), "employee-1")).rejects.toBeInstanceOf(GuardAuthenticationError);
  });

  it("rejects a retired employee at authentication", async () => {
    maybeSingle
      .mockResolvedValueOnce({ data: { employee_id: "employee-1" }, error: null })
      .mockResolvedValueOnce({ data: { id: "employee-1", is_retired: true }, error: null });
    await expect(requireGuardEmployee(cookieRequest(), "employee-1")).rejects.toBeInstanceOf(GuardAuthorizationError);
  });

  it("revokes the cookie session without returning or storing the raw token", async () => {
    const request = new Request("https://example.test/api", { headers: { Cookie: "ollbareun_guard_session=token" } });
    await revokeGuardAuthSession(request);
    expect(update).toHaveBeenCalledWith({ revoked_at: expect.any(String) });
    expect(eq).toHaveBeenCalledWith("token_hash", expect.stringMatching(/^[0-9a-f]{64}$/));
  });
});
