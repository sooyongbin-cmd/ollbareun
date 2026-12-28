import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GuardSessionGate from "./guard-session-gate";
import { clearStoredGuardSession, writeStoredGuardSession } from "../guard-session-storage";

const replace = vi.fn();
const router = { replace };
let pathname = "/guard/main";

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => router,
}));

describe("GuardSessionGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pathname = "/guard/main";
    clearStoredGuardSession();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("does not block the fresh login snapshot while validating it in the background, and still redirects on denial", async () => {
    writeStoredGuardSession({ employee: { id: "employee-1" } }, { newLogin: true });
    const deferred: { resolve?: (response: Response) => void } = {};
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { deferred.resolve = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<GuardSessionGate />);
    expect(view.queryByText("처리중...")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/guard/session");
    await act(async () => { deferred.resolve?.(new Response(null, { status: 403 })); });
    expect(replace).toHaveBeenCalledWith("/guard");
    expect(window.localStorage.getItem("ollbareun.guard.session")).toBeNull();
  });

  it("does not trust a localStorage imitation of the fresh login marker", () => {
    window.localStorage.setItem("ollbareun.guard.session", JSON.stringify({ employee: { id: "employee-1" }, freshLogin: true }));
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const view = render(<GuardSessionGate />);
    expect(view.getByText("처리중...")).toBeInTheDocument();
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


  it("refreshes a previously validated HOME return without blocking the durable display", async () => {
    window.localStorage.setItem("ollbareun.guard.session", JSON.stringify({ employee: { id: "employee-1", name: "기존 이름" } }));
    const deferred: { resolve?: (response: Response) => void } = {};
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ session: { employee: { id: "employee-1", name: "확인 이름" } } }))
      .mockResolvedValueOnce(Response.json({ session: { employee: { id: "employee-1", name: "확인 이름" } } }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { deferred.resolve = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<GuardSessionGate />);
    await waitFor(() => expect(view.queryByText("처리중...")).toBeNull());

    pathname = "/guard/main/profile";
    view.rerender(<GuardSessionGate />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    pathname = "/guard/main";
    view.rerender(<GuardSessionGate />);
    expect(view.queryByText("처리중...")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(window.localStorage.getItem("ollbareun.guard.session")!).employee.name).toBe("확인 이름");

    deferred.resolve?.(Response.json({ session: { employee: { id: "employee-1", name: "최신 이름" } } }));
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem("ollbareun.guard.session")!).employee.name).toBe("최신 이름"));
    expect(replace).not.toHaveBeenCalled();
  });

  it("redirects on unauthorized background HOME refresh despite cached data", async () => {
    window.localStorage.setItem("ollbareun.guard.session", JSON.stringify({ employee: { id: "employee-1" } }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ session: { employee: { id: "employee-1" } } }))
      .mockResolvedValueOnce(Response.json({ session: { employee: { id: "employee-1" } } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<GuardSessionGate />);
    await waitFor(() => expect(view.queryByText("처리중...")).toBeNull());
    pathname = "/guard/main/profile";
    view.rerender(<GuardSessionGate />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    pathname = "/guard/main";
    view.rerender(<GuardSessionGate />);
    expect(view.queryByText("처리중...")).toBeNull();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/guard"));
    expect(window.localStorage.getItem("ollbareun.guard.session")).toBeNull();
  });

  it("does not resurrect a session cleared while its validation request is pending", async () => {
    window.localStorage.setItem("ollbareun.guard.session", JSON.stringify({ employee: { id: "employee-1" } }));
    const deferred: { resolve?: (response: Response) => void } = {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { deferred.resolve = resolve; })));
    const view = render(<GuardSessionGate />);
    clearStoredGuardSession();
    await act(async () => { deferred.resolve?.(Response.json({ session: { employee: { id: "employee-1" } } })); });
    expect(window.localStorage.getItem("ollbareun.guard.session")).toBeNull();
    await waitFor(() => expect(view.queryByText("처리중...")).toBeNull());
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
