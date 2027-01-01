import webpush from "web-push";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { listDailyEducationAttendingEmployeeIds, loadMonthlyEducationAttendance } from "./safety-education-attendance";
import { sendWorkerEducationApns } from "./worker-apns";
import { processDueEducationReminderJobs, sendEducationReminderNotifications, sendMonthlyEducationReminderNotifications } from "./education-reminder-notifications";

vi.mock("./safety-education-attendance", () => ({ listDailyEducationAttendingEmployeeIds: vi.fn(), loadMonthlyEducationAttendance: vi.fn() }));

vi.mock("./worker-apns", () => ({ sendWorkerEducationApns: vi.fn(), sendWorkerEducationBadge: vi.fn() }));

vi.mock("web-push", () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: vi.fn(),
  },
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: vi.fn(),
}));

const workDate = "2026-10-07";
const employeeIds = ["employee-1", "employee-2", "employee-3", "employee-4"];

function pagedRows(data: unknown[]) {
  return {
    select: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

describe("sendEducationReminderNotifications", () => {
  let endpoint: string;
  let activeJobChecks: boolean[];
  let jobUpdates: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.clearAllMocks();
    endpoint = "https://push.example.test/employee-1";
    activeJobChecks = [true, true];
    jobUpdates = vi.fn().mockReturnThis();
    const claimResult = { data: [{ work_record_id: "shift-1", employee_id: "employee-1", work_date: workDate, due_at: `${workDate}T00:00:00Z`, attempts: 1 }], error: null };
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "public-key";
    process.env.VAPID_PRIVATE_KEY = "private-key";

    vi.mocked(listDailyEducationAttendingEmployeeIds).mockImplementation(async (_date, ids) =>
      ids.filter((id) => id !== "employee-4"));
    const from = vi.fn((table: string) => {
      if (table === "education_reminder_jobs") {
        const query = {
          update: jobUpdates,
          eq: vi.fn().mockReturnThis(),
          not: vi.fn().mockReturnThis(),
          is: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockImplementation(async () => ({
            data: activeJobChecks.shift() ? { work_record_id: "shift-1" } : null, error: null,
          })),
          then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
        };
        return query;
      }
      if (table === "employees") {
        const employees = [
          { id: "employee-1", name: "홍길동", is_retired: false },
          { id: "employee-2", name: "이순신", is_retired: false },
          { id: "employee-3", name: "은퇴자", is_retired: true },
          { id: "employee-4", name: "미출근자", is_retired: false },
        ];
        return { select: () => ({ in: (_column: string, ids: string[]) =>
          Promise.resolve({ data: employees.filter((employee) => ids.includes(employee.id)), error: null }) }) };
      }
      if (table === "education_resources") {
        return pagedRows([
          { id: "daily", title: "일일교육", education_type: "일일", startdate: workDate, enddate: workDate, created_at: "2026-10-07T00:00:00Z" },
          { id: "monthly", title: "월간교육", education_type: "월간", startdate: "2026-10-01", enddate: "2026-10-31", created_at: "2026-10-01T00:00:00Z" },
          { id: "expired", title: "만료 교육", education_type: "일일", startdate: "2026-09-01", enddate: "2026-09-30", created_at: "2026-09-01T00:00:00Z" },
        ]);
      }
      if (table === "education_completions") {
        return pagedRows([
          { id: "1", employee_id: "employee-1", title: "월간교육", education_type: "월간", work_date: "2026-10-03" },
          { id: "2", employee_id: "employee-1", title: "일일교육", education_type: "일일", work_date: "2026-10-06" },
          { id: "3", employee_id: "employee-2", title: "일일교육", education_type: "일일", work_date: workDate },
          { id: "4", employee_id: "employee-2", title: "월간교육", education_type: "월간", work_date: workDate },
        ]);
      }
      if (table === "push_subscriptions") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({
              data: [
                {
                  employee_id: "employee-1",
                  endpoint,
                  p256dh: "p256dh-key",
                  auth: "auth-secret",
                },
              ],
              error: null,
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    vi.mocked(getSupabaseAdmin).mockReturnValue({ from, rpc: vi.fn((name: string) =>
      name === "update_worker_education_badge" ? Promise.resolve({ data: 2, error: null }) : Promise.resolve(claimResult)
    ) } as never);
    vi.mocked(webpush.sendNotification).mockResolvedValue({} as never);
  });

  it("sends reminders to active employees with incomplete education and includes the safety URL", async () => {
    const result = await sendEducationReminderNotifications({ workDate, employeeIds });

    expect(result.successCount).toBe(1);
    expect(result.notifiedEmployeeIds).toEqual(["employee-1"]);
    expect(result.unregisteredEmployeeIds).toEqual([]);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);

    const payload = JSON.parse(vi.mocked(webpush.sendNotification).mock.calls[0][1] as string);
    expect(payload.data.url).toBe("/guard/main/safety");
    expect(payload.title).toContain("안전교육");
    expect(payload.body).toBe("홍길동 님 1건의 교육을 이수해주세요.");
  });

  it("sends iOS reminders via APNs without requiring Web Push credentials", async () => {
    endpoint = `apns:production:${"ab".repeat(32)}`;
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    try {
      const result = await sendEducationReminderNotifications({ workDate, employeeIds });
      expect(result.notifiedEmployeeIds).toEqual(["employee-1"]);
      expect(sendWorkerEducationApns).toHaveBeenCalledWith(endpoint, expect.objectContaining({
        title: "안전교육 이수 독려 알림",
        body: "홍길동 님 1건의 교육을 이수해주세요.",
        data: { url: "/guard/main/safety" },
      }), 2);
      expect(webpush.sendNotification).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sends a queued reminder when the claimed shift is still open", async () => {
    const result = await processDueEducationReminderJobs();
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(result.successCount).toBe(1);
    expect(jobUpdates).toHaveBeenCalledWith(expect.objectContaining({ status: "sent" }));
  });

  it("does not send or retry a job cancelled after it was claimed", async () => {
    activeJobChecks = [false];
    const result = await processDueEducationReminderJobs();
    expect(webpush.sendNotification).not.toHaveBeenCalled();
    expect(result.successCount).toBe(0);
    expect(result.failedCount).toBe(0);
    expect(jobUpdates).not.toHaveBeenCalledWith(expect.objectContaining({ status: "pending" }));
  });

  it("rechecks checkout immediately before sending to a device", async () => {
    activeJobChecks = [true, false];
    const result = await processDueEducationReminderJobs();
    expect(webpush.sendNotification).not.toHaveBeenCalled();
    expect(result.successCount).toBe(0);
    expect(jobUpdates).not.toHaveBeenCalledWith(expect.objectContaining({ status: "pending" }));
  });

  it("uses monthly list eligibility, excluding daily-only, retired and out-of-filter employees", async () => {
    vi.mocked(loadMonthlyEducationAttendance).mockResolvedValue({
      resourceCounts: { daily: 1, monthly: 2, quarterly: 1, semiannual: 0, other: 1 },
      summaryRows: [
        { employeeId: "employee-1", employeeName: "홍길동", monthly: 1, quarterly: 0, semiannual: 0, other: 1 },
        { employeeId: "employee-2", employeeName: "이순신", monthly: 2, quarterly: 1, semiannual: 0, other: 1 },
        { employeeId: "employee-3", employeeName: "은퇴자", monthly: 0, quarterly: 0, semiannual: 0, other: 0 },
        { employeeId: "employee-4", employeeName: "미출근자", monthly: 2, quarterly: 1, semiannual: 0, other: 0 },
        { employeeId: "outside", employeeName: "조회제외", monthly: 0, quarterly: 0, semiannual: 0, other: 0 },
      ],
      detailRows: [{ employeeId: "employee-2", employeeName: "이순신", workDate, daily: false, subjects: [{ resourceId: "d", isCompleted: false }] }],
      dailySubjects: [{ id: "d", title: "일일교육" }],
    });
    const result = await sendMonthlyEducationReminderNotifications({ yearMonth: "2026-10", employeeIds });
    expect(listDailyEducationAttendingEmployeeIds).not.toHaveBeenCalled();
    expect(result.notifiedEmployeeIds).toEqual(["employee-1"]);
    expect(result.unregisteredEmployeeIds).toEqual(["employee-4"]);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(vi.mocked(webpush.sendNotification).mock.calls[0][1] as string);
    expect(payload.body).toContain("미이수 교육 2건");
    expect(payload.data.url).toBe("/guard/main/safety");
  });

  it("does not load or send monthly reminders with an empty list", async () => {
    const result = await sendMonthlyEducationReminderNotifications({ yearMonth: "2026-10", employeeIds: [] });
    expect(loadMonthlyEducationAttendance).not.toHaveBeenCalled();
    expect(result.successCount).toBe(0);
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });

  it("limits reminder targets when employeeIds are provided", async () => {
    await sendEducationReminderNotifications({ workDate, employeeIds: ["employee-2"] });

    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });

  it("does not send to everyone when an empty employeeIds filter is provided", async () => {
    const result = await sendEducationReminderNotifications({ workDate, employeeIds: [] });

    expect(result.successCount).toBe(0);
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
});
