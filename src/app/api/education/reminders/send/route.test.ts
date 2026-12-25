vi.mock("@/lib/manager-auth", () => ({ getManagerUser: vi.fn().mockResolvedValue({ id: "manager-1" }) }));
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendEducationReminderNotifications, sendMonthlyEducationReminderNotifications } from "@/lib/education-reminder-notifications";
import { educationToday } from "@/lib/education-periods";
import { POST } from "./route";

vi.mock("@/lib/education-reminder-notifications", () => ({
  sendEducationReminderNotifications: vi.fn(),
  sendMonthlyEducationReminderNotifications: vi.fn(),
}));

describe("POST /api/education/reminders/send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sendEducationReminderNotifications).mockResolvedValue({
      success: true,
      successCount: 1,
      failedCount: 0,
      unregisteredCount: 0,
      notifiedEmployees: ["홍길동"],
      notifiedEmployeeIds: ["employee-1"],
      unregisteredEmployees: [],
      unregisteredEmployeeIds: [],
      failedEmployees: [],
    });
  });

  it("passes employee ids to the reminder sender", async () => {
    const employeeIds = ["a1e11111-1111-4111-8111-111111111111"];
    const workDate = educationToday();
    const response = await POST(
      new Request("http://localhost/api/education/reminders/send", {
        method: "POST",
        body: JSON.stringify({ workDate, employeeIds }),
      }),
    );

    await expect(response.json()).resolves.toMatchObject({ success: true, successCount: 1 });
    expect(sendEducationReminderNotifications).toHaveBeenCalledWith({ workDate, employeeIds });
  });
  it("routes monthly requests separately and preserves the selected month", async () => {
    const employeeIds = ["a1e11111-1111-4111-8111-111111111111"];
    const yearMonth = "2026-10";
    vi.mocked(sendMonthlyEducationReminderNotifications).mockResolvedValue({ success: true, successCount: 0, failedCount: 0, unregisteredCount: 0, notifiedEmployees: [], notifiedEmployeeIds: [], unregisteredEmployees: [], unregisteredEmployeeIds: [], failedEmployees: [] });
    const response = await POST(new Request("http://localhost/api/education/reminders/send", { method: "POST", body: JSON.stringify({ yearMonth, employeeIds }) }));
    expect(response.status).toBe(200);
    expect(sendMonthlyEducationReminderNotifications).toHaveBeenCalledWith({ yearMonth, employeeIds });
    expect(sendEducationReminderNotifications).not.toHaveBeenCalled();
  });
  it.each([
    { yearMonth: "2026-13", employeeIds: [] },
    { workDate: "2000-01-01", employeeIds: [] },
    { workDate: educationToday() },
  ])("rejects invalid scope before sending", async (body) => {
    const response = await POST(new Request("http://localhost/api/education/reminders/send", {
      method: "POST",
      body: JSON.stringify(body),
    }));
    expect(response.status).toBe(400);
    expect(sendEducationReminderNotifications).not.toHaveBeenCalled();
    expect(sendMonthlyEducationReminderNotifications).not.toHaveBeenCalled();
  });

});
