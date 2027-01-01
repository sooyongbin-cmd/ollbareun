import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { requireGuardEmployee, guardAuthErrorStatus } from "@/lib/guard-auth-session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { acknowledgeWorkerEducationNotifications } from "@/lib/worker-education-badges";

vi.mock("@/lib/guard-auth-session", () => ({ requireGuardEmployee: vi.fn(), guardAuthErrorStatus: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdmin: vi.fn() }));
vi.mock("@/lib/worker-education-badges", () => ({ acknowledgeWorkerEducationNotifications: vi.fn() }));

function request(employeeId: string) {
  return new Request("https://www.olbareum.com/api/guard/education/notifications/read", {
    method: "POST", body: JSON.stringify({ employeeId }),
  });
}

describe("education notification read endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireGuardEmployee).mockResolvedValue({ id: "worker-1" } as never);
    vi.mocked(acknowledgeWorkerEducationNotifications).mockResolvedValue(undefined);
  });

  it("uses the authenticated worker identity", async () => {
    const req = request("worker-1");
    expect((await POST(req)).status).toBe(200);
    expect(requireGuardEmployee).toHaveBeenCalledWith(req, "worker-1");
    expect(acknowledgeWorkerEducationNotifications).toHaveBeenCalledWith(getSupabaseAdmin(), "worker-1");
  });

  it("rejects unauthorized and mismatched sessions without clearing alerts", async () => {
    vi.mocked(requireGuardEmployee).mockRejectedValue(new Error("Unauthorized"));
    vi.mocked(guardAuthErrorStatus).mockReturnValue(403);
    expect((await POST(request("worker-2"))).status).toBe(403);
    expect(acknowledgeWorkerEducationNotifications).not.toHaveBeenCalled();
  });
});
