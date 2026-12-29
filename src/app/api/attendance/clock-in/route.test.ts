import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  requireGuardEmployee,
  renewGuardAuthSessionAfterClockIn,
} from "@/lib/guard-auth-session";
import { clockIn, type AttendanceRow } from "@/lib/phase1-data";
import { POST } from "./route";
import { isInAppReviewEnabled } from "@/lib/system-configs";

vi.mock("@/lib/guard-auth-session", () => ({
  requireGuardEmployee: vi.fn(),
  renewGuardAuthSessionAfterClockIn: vi.fn(),
  guardAuthErrorStatus: (error: { status?: number }, fallback: number) => error?.status ?? fallback,
}));
vi.mock("@/lib/phase1-data", () => ({ clockIn: vi.fn() }));
vi.mock("@/lib/system-configs", () => ({ isInAppReviewEnabled: vi.fn() }));

const attendance: AttendanceRow = {
  id: "record-1",
  employee_id: "employee-1",
  worksite_id: "site-1",
  work_date: "2026-12-29",
  intime: "2026-12-29T00:00:00Z",
  outtime: "2026-12-29T09:00:00Z",
  work_intime: "2026-12-29T00:00:00Z",
  work_outtime: null,
  intime_status: "2",
  outtime_status: "0",
  created_at: "2026-12-28T00:00:00Z",
  updated_at: "2026-12-29T00:00:00Z",
};
const setCookie = "ollbareun_guard_session=token; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000";
const body = { employeeId: "employee-1", worksiteId: "site-1", latitude: 35.1, longitude: 129.1 };
function request() {
  return new Request("https://example.test/api/attendance/clock-in", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: "ollbareun_guard_session=token" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/attendance/clock-in session renewal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireGuardEmployee).mockResolvedValue({ id: "employee-1", name: "테스트", role: "경비원", is_retired: false });
    vi.mocked(clockIn).mockResolvedValue(attendance);
    vi.mocked(isInAppReviewEnabled).mockResolvedValue(false);
    vi.mocked(renewGuardAuthSessionAfterClockIn).mockResolvedValue(setCookie);
  });

  it("renews the authenticated session only after the attendance record is saved", async () => {
    const req = request();
    const response = await POST(req);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ attendance, inAppReviewEnabled: false });
    expect(response.headers.get("set-cookie")).toBe(setCookie);
    expect(clockIn).toHaveBeenCalledWith(body);
    expect(renewGuardAuthSessionAfterClockIn).toHaveBeenCalledWith(req, "employee-1");
    expect(vi.mocked(clockIn).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(renewGuardAuthSessionAfterClockIn).mock.invocationCallOrder[0],
    );
  });

  it.each(["근무지 반경 이탈", "이미 출근 처리되었습니다."])("does not renew after a rejected clock-in: %s", async (message) => {
    vi.mocked(clockIn).mockRejectedValue(new Error(message));
    const response = await POST(request());
    expect(response.status).toBe(400);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(renewGuardAuthSessionAfterClockIn).not.toHaveBeenCalled();
    expect(isInAppReviewEnabled).not.toHaveBeenCalled();
  });

  it.each([401, 403])("does not write attendance or renew an invalid session: %d", async (status) => {
    vi.mocked(requireGuardEmployee).mockRejectedValue(Object.assign(new Error("인증 실패"), { status }));
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(clockIn).not.toHaveBeenCalled();
    expect(renewGuardAuthSessionAfterClockIn).not.toHaveBeenCalled();
  });

  it("returns the recorded successful attendance if the session expired or was revoked while saving", async () => {
    vi.mocked(renewGuardAuthSessionAfterClockIn).mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ attendance, inAppReviewEnabled: false });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("preserves successful attendance even when session renewal throws", async () => {
    vi.mocked(renewGuardAuthSessionAfterClockIn).mockRejectedValue(new Error("database unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await POST(request());
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ attendance, inAppReviewEnabled: false });
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(warn).toHaveBeenCalled();
      expect(clockIn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("POST /api/attendance/clock-in review configuration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireGuardEmployee).mockResolvedValue({ id: "employee-1", name: "테스트", role: "경비원", is_retired: false });
    vi.mocked(clockIn).mockResolvedValue(attendance);
    vi.mocked(renewGuardAuthSessionAfterClockIn).mockResolvedValue(setCookie);
  });

  it.each([true, false])("returns the current review flag %s for an on-time clock-in", async (enabled) => {
    vi.mocked(isInAppReviewEnabled).mockResolvedValue(enabled);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ attendance, inAppReviewEnabled: enabled });
    expect(isInAppReviewEnabled).toHaveBeenCalledTimes(1);
  });

  it("does not enable review after a late clock-in", async () => {
    vi.mocked(isInAppReviewEnabled).mockResolvedValue(true);
    const late = { ...attendance, intime_status: "1" } as AttendanceRow;
    vi.mocked(clockIn).mockResolvedValue(late);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ attendance: late, inAppReviewEnabled: false });
    expect(isInAppReviewEnabled).not.toHaveBeenCalled();
  });

  it("preserves a successful clock-in if the settings query throws", async () => {
    vi.mocked(isInAppReviewEnabled).mockRejectedValue(new Error("unavailable"));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ attendance, inAppReviewEnabled: false });
  });
});
