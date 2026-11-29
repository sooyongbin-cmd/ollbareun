import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GuardSessionGate from "./guard-session-gate";

const replace = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/guard/main",
  useRouter: () => ({ replace }),
}));

describe("GuardSessionGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("keeps and refreshes an active durable session", async () => {
    window.localStorage.setItem(
      "ollbareun.guard.session",
      JSON.stringify({
        employee: { id: "employee-1", name: "이전 이름" },
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            session: {
              employee: { id: "employee-1", name: "홍길동" },
              assignment: null,
              worksite: null,
              attendance: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const view = render(<GuardSessionGate />);
    expect(view.getByText("처리중...")).toBeInTheDocument();

    await waitFor(() => {
      const session = JSON.parse(
        window.localStorage.getItem("ollbareun.guard.session") ?? "{}",
      );
      expect(session.employee.name).toBe("홍길동");
    });
    await waitFor(() => expect(view.queryByText("처리중...")).toBeNull());
    expect(replace).not.toHaveBeenCalled();
  });

  it("clears a revoked employee session", async () => {
    window.localStorage.setItem(
      "ollbareun.guard.session",
      JSON.stringify({ employee: { id: "employee-1" } }),
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 403 })));

    render(<GuardSessionGate />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/guard"));
    expect(window.localStorage.getItem("ollbareun.guard.session")).toBeNull();
  });
});
