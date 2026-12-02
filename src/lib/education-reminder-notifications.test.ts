import webpush from "web-push";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendWorkerEducationApns } from "./worker-apns";
import { sendEducationReminderNotifications } from "./education-reminder-notifications";

vi.mock("./worker-apns", () => ({ sendWorkerEducationApns: vi.fn() }));

vi.mock("web-push", () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: vi.fn(),
  },
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: vi.fn(),
}));

function createSelectResult(data: unknown[]) {
  return {
    select: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

describe("sendEducationReminderNotifications", () => {
  let endpoint: string;
  beforeEach(() => {
    vi.clearAllMocks();
    endpoint = "https://push.example.test/employee-1";
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "public-key";
    process.env.VAPID_PRIVATE_KEY = "private-key";

    const from = vi.fn((table: string) => {
      if (table === "employees") {
        return createSelectResult([
          { id: "employee-1", name: "홍길동", is_retired: false },
          { id: "employee-2", name: "이순신", is_retired: false },
          { id: "employee-3", name: "은퇴자", is_retired: true },
        ]);
      }
      if (table === "education_resources") {
        return createSelectResult([{ id: "resource-1" }, { id: "resource-2" }]);
      }
      if (table === "education_completions") {
        return createSelectResult([
          { employee_id: "employee-1", resource_id: "resource-1", is_completed: true },
          { employee_id: "employee-2", resource_id: "resource-1", is_completed: true },
          { employee_id: "employee-2", resource_id: "resource-2", is_completed: true },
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

    vi.mocked(getSupabaseAdmin).mockReturnValue({ from, rpc: vi.fn(() => ({ range: vi.fn().mockResolvedValue({ data: [
      { employee_id: "employee-1", resource_id: "resource-1", is_completed: true },
      { employee_id: "employee-2", resource_id: "resource-1", is_completed: true },
      { employee_id: "employee-2", resource_id: "resource-2", is_completed: true },
    ], error: null }) })) } as never);
    vi.mocked(webpush.sendNotification).mockResolvedValue({} as never);
  });

  it("sends reminders to active employees with incomplete education and includes the safety URL", async () => {
    const result = await sendEducationReminderNotifications();

    expect(result.successCount).toBe(1);
    expect(result.notifiedEmployeeIds).toEqual(["employee-1"]);
    expect(result.unregisteredEmployeeIds).toEqual([]);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);

    const payload = JSON.parse(vi.mocked(webpush.sendNotification).mock.calls[0][1] as string);
    expect(payload.data.url).toBe("/guard/main/safety");
    expect(payload.title).toContain("안전교육");
  });

  it("sends iOS reminders via APNs without requiring Web Push credentials", async () => {
    endpoint = `apns:production:${"ab".repeat(32)}`;
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    try {
      const result = await sendEducationReminderNotifications();
      expect(result.notifiedEmployeeIds).toEqual(["employee-1"]);
      expect(sendWorkerEducationApns).toHaveBeenCalledWith(endpoint, expect.objectContaining({
        title: "안전교육 이수 독려 알림",
        body: "홍길동 님 1건의 교육을 이수해주세요.",
        data: { url: "/guard/main/safety" },
      }));
      expect(webpush.sendNotification).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("limits reminder targets when employeeIds are provided", async () => {
    await sendEducationReminderNotifications({ employeeIds: ["employee-2"] });

    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });

  it("does not send to everyone when an empty employeeIds filter is provided", async () => {
    const result = await sendEducationReminderNotifications({ employeeIds: [] });

    expect(result.successCount).toBe(0);
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
});
