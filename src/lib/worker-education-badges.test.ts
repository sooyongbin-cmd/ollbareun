import { beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeWorkerEducationNotifications, sendCountedEducationApns } from "./worker-education-badges";
import { sendWorkerEducationApns, sendWorkerEducationBadge } from "./worker-apns";

vi.mock("./worker-apns", () => ({
  sendWorkerEducationApns: vi.fn(),
  sendWorkerEducationBadge: vi.fn(),
}));

const employeeId = "worker-1";
const endpoint = "apns:production:" + "ab".repeat(32);
const alert = { title: "Safety", body: "Complete training" };

describe("iOS education notification badge", () => {
  const rpc = vi.fn();
  const like = vi.fn();
  const admin = { rpc, from: vi.fn(() => ({
    select: vi.fn(() => ({ eq: vi.fn(() => ({ like })) })),
  })) } as never;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(sendWorkerEducationApns).mockResolvedValue(undefined);
    vi.mocked(sendWorkerEducationBadge).mockResolvedValue(undefined);
    like.mockResolvedValue({ data: [{ endpoint }], error: null });
    vi.mocked((admin as { from: ReturnType<typeof vi.fn> }).from).mockImplementation(() => ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ like })) })),
    }));
  });

  it("uses the unread count from the ledger instead of the missing education count", async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    await sendCountedEducationApns(admin, employeeId, endpoint, "manual:1", alert);
    expect(sendWorkerEducationApns).toHaveBeenCalledWith(endpoint, alert, 2);
    expect(rpc).toHaveBeenNthCalledWith(1, "update_worker_education_badge", {
      p_employee_id: employeeId, p_operation: "reserve", p_event_key: "manual:1",
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "update_worker_education_badge", {
      p_employee_id: employeeId, p_operation: "sent", p_event_key: "manual:1",
    });
    expect(sendWorkerEducationBadge).not.toHaveBeenCalled();
  });

  it("reconciles a concurrent read", async () => {
    rpc.mockResolvedValueOnce({ data: 2, error: null }).mockResolvedValueOnce({ data: 0, error: null });
    await sendCountedEducationApns(admin, employeeId, endpoint, "attendance:1", alert);
    expect(sendWorkerEducationBadge).toHaveBeenCalledWith(endpoint, 0);
  });

  it("excludes a failed push and preserves the provider error", async () => {
    const error = new Error("APNs unavailable");
    vi.mocked(sendWorkerEducationApns).mockRejectedValue(error);
    rpc.mockResolvedValueOnce({ data: 2, error: null }).mockResolvedValueOnce({ data: 1, error: null });
    await expect(sendCountedEducationApns(admin, employeeId, endpoint, "month-end:1", alert)).rejects.toBe(error);
    expect(rpc).toHaveBeenLastCalledWith("update_worker_education_badge", {
      p_employee_id: employeeId, p_operation: "failed", p_event_key: "month-end:1",
    });
    expect(sendWorkerEducationBadge).toHaveBeenCalledWith(endpoint, 1);
  });

  it("preserves existing alert delivery if the schema is not deployed yet", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "function not found" } });
    await sendCountedEducationApns(admin, employeeId, endpoint, "manual:1", alert);
    expect(sendWorkerEducationApns).toHaveBeenCalledWith(endpoint, alert, 1);
  });

  it("marks a worker's iOS alerts read and sends a badge-only zero", async () => {
    rpc.mockResolvedValue({ data: 0, error: null });
    await acknowledgeWorkerEducationNotifications(admin, employeeId);
    expect(like).toHaveBeenCalledWith("endpoint", "apns:%");
    expect(rpc).toHaveBeenCalledWith("update_worker_education_badge", {
      p_employee_id: employeeId, p_operation: "read", p_event_key: null,
    });
    expect(sendWorkerEducationBadge).toHaveBeenCalledWith(endpoint, 0);
    expect(sendWorkerEducationApns).not.toHaveBeenCalled();
  });

  it("does not touch the ledger or send an update for Android/Web Push", async () => {
    like.mockResolvedValue({ data: [], error: null });
    await acknowledgeWorkerEducationNotifications(admin, employeeId);
    expect(rpc).not.toHaveBeenCalled();
    expect(sendWorkerEducationBadge).not.toHaveBeenCalled();
  });
});
