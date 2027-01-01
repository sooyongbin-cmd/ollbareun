import { describe, expect, it } from "vitest";
import { workerEducationApnsPayload } from "./worker-apns";

describe("worker APNs education payload", () => {
  it("places the actual count in aps.badge, including zero", () => {
    const alert = { title: "교육", body: "교육을 확인해 주세요" };
    expect(workerEducationApnsPayload(alert, 2)).toEqual({
      aps: { alert, sound: "default", badge: 2 }, educationReminder: true,
    });
    expect(workerEducationApnsPayload(alert, 0).aps.badge).toBe(0);
  });
});
