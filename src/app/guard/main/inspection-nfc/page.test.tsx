import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GuardInspectionNfcScreen } from "./inspection-nfc-screen";

const qrPayload = {
  type: "ollbareun-site-inspection",
  version: 1,
  siteId: "site-1",
  worksiteId: "work-1",
  worksiteName: "본사",
  siteName: "정문",
};

function setGuardSession() {
  window.sessionStorage.setItem(
    "ollbareun.guard.session",
    JSON.stringify({
      employee: { id: "emp-1", name: "홍길동" },
      worksite: { id: "work-1", name: "본사" },
    }),
  );
}

function stubInspectionLogFetch() {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/api/inspection/logs")) {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        employeeId: "emp-1",
        employeeName: "홍길동",
        qrPayload,
      });
      return Response.json({ log: { id: "log-1" } });
    }
    return Response.json({}, { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("guard inspection NFC screen (legacy presentation)", () => {
  it("uses the cleaner title and marks only today's own worksite inspections complete", async () => {
    window.sessionStorage.setItem("ollbareun.guard.session", JSON.stringify({ employee: { id: "emp-1", name: "홍길동", role: "미화원" }, worksite: { id: "work-1" } }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/inspection/sites") return Response.json({ sites: [
        { id: "site-1", name: "정문", worksite_id: "work-1" },
        { id: "site-2", name: "후문", worksite_id: "work-1" },
        { id: "site-3", name: "다른 근무지", worksite_id: "work-2" },
      ] });
      return Response.json({ logs: [
        { inspection_site_id: "site-1", employee_id: "emp-1", worksite_id: "work-1", inspected_at: new Date().toISOString() },
        { inspection_site_id: "site-2", employee_id: "emp-2", worksite_id: "work-1", inspected_at: new Date().toISOString() },
        { inspection_site_id: "site-2", employee_id: "emp-1", worksite_id: "work-1", inspected_at: "2000-01-01T00:00:00Z" },
      ] });
    }));
    render(<GuardInspectionNfcScreen />);
    expect(screen.getByRole("heading", { name: "청소구역(NFC태그)" })).toBeInTheDocument();
    const front = await screen.findByText("정문");
    expect(within(front.closest("li")!).getByText("점검완료")).toBeInTheDocument();
    expect(within(screen.getByText("후문").closest("li")!).queryByText("점검완료")).not.toBeInTheDocument();
    expect(screen.queryByText("다른 근무지")).not.toBeInTheDocument();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
    setGuardSession();
    window.history.pushState({}, "", "/guard/main/inspection-nfc");
    Reflect.deleteProperty(window, "NDEFReader");
  });

  it("saves inspection from the payload query parameter", async () => {
    const fetch = stubInspectionLogFetch();
    const encodedPayload = encodeURIComponent(JSON.stringify(qrPayload));
    window.history.pushState({}, "", `/guard/main/inspection-nfc?payload=${encodedPayload}`);

    render(<GuardInspectionNfcScreen />);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/inspection/logs",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(await screen.findByText("NFC 태그 점검이 저장되었습니다.")).toBeInTheDocument();
  });

  it("saves inspection from a short site id query parameter", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/inspection/sites/site-1")) {
        return Response.json({
          site: {
            id: "site-1",
            worksite_id: "work-1",
            worksite_name: "본사",
            name: "정문",
          },
        });
      }

      if (url.endsWith("/api/inspection/logs")) {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          employeeId: "emp-1",
          employeeName: expect.any(String),
          qrPayload,
        });
        return Response.json({ log: { id: "log-1" } });
      }

      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal("fetch", fetch);
    window.history.pushState({}, "", "/guard/main/inspection-nfc?s=site-1");

    render(<GuardInspectionNfcScreen />);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/api/inspection/sites/site-1");
    });
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/inspection/logs",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("shows a site lookup error instead of remaining on the NFC read status", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/api/inspection/sites/site-1")) {
        return Response.json({ error: "배정된 근무지의 점검지만 조회할 수 있습니다." }, { status: 403 });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal("fetch", fetch);
    window.history.pushState({}, "", "/guard/main/inspection-nfc?s=site-1");

    render(<GuardInspectionNfcScreen />);

    expect(await screen.findByText("배정된 근무지의 점검지만 조회할 수 있습니다.")).toBeInTheDocument();
    expect(screen.queryByText("NFC 태그 자료를 읽었습니다. 처리 중입니다.")).not.toBeInTheDocument();
  });

  it("removes the initial site query parameter and reloads after confirming a successful save", async () => {
    const reload = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/inspection/sites/site-1")) {
        return Response.json({
          site: {
            id: "site-1",
            worksite_id: "work-1",
            worksite_name: "Worksite",
            name: "Gate",
          },
        });
      }

      if (url.endsWith("/api/inspection/logs")) {
        return Response.json({ log: { id: "log-1" } });
      }

      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal("fetch", fetch);
    window.history.pushState({}, "", "/guard/main/inspection-nfc?s=site-1");

    render(<GuardInspectionNfcScreen />);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/inspection/logs",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(window.location.pathname).toBe("/guard/main/inspection-nfc");
    expect(window.location.search).toBe("");
    act(() => {
      screen.getByRole("button", { name: "확인" }).click();
    });
    expect(reload).toHaveBeenCalledWith(0);
  });

  it("keeps the initial site query parameter when saving fails", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/inspection/sites/site-1")) {
        return Response.json({
          site: {
            id: "site-1",
            worksite_id: "work-1",
            worksite_name: "Worksite",
            name: "Gate",
          },
        });
      }

      if (url.endsWith("/api/inspection/logs")) {
        return Response.json({ error: "save failed" }, { status: 400 });
      }

      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal("fetch", fetch);
    window.history.pushState({}, "", "/guard/main/inspection-nfc?s=site-1");

    render(<GuardInspectionNfcScreen />);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/inspection/logs",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(window.location.search).toBe("?s=site-1");
  });

  it("saves inspection when Web NFC reads a URL record", async () => {
    const fetch = stubInspectionLogFetch();
    let reader: { scan: ReturnType<typeof vi.fn>; onreading: ((event: unknown) => void) | null } | null = null;
    Object.defineProperty(window, "NDEFReader", {
      configurable: true,
      value: vi.fn(function NDEFReader(this: typeof reader) {
        reader = {
          scan: vi.fn(async () => undefined),
          onreading: null,
        };
        return reader;
      }),
    });
    const nfcUrl = `https://example.com/guard/main/inspection-nfc?payload=${encodeURIComponent(JSON.stringify(qrPayload))}`;

    render(<GuardInspectionNfcScreen />);

    await waitFor(() => {
      expect(reader?.scan).toHaveBeenCalled();
    });
    act(() => {
      reader?.onreading?.({
        message: {
          records: [
            {
              recordType: "url",
              data: new TextEncoder().encode(nfcUrl).buffer,
            },
          ],
        },
      });
    });

    expect(await screen.findByText("NFC 태그 자료를 읽었습니다. 처리 중입니다.")).toBeInTheDocument();

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/inspection/logs",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(await screen.findByText("NFC 태그 처리가 완료되었습니다.")).toBeInTheDocument();
  });

  it("shows guidance when Web NFC is not supported", async () => {
    const fetch = stubInspectionLogFetch();

    render(<GuardInspectionNfcScreen />);

    expect(await screen.findByText("이 브라우저에서는 NFC 태그 읽기를 사용할 수 없습니다.")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("/api/inspection/logs", expect.objectContaining({ method: "POST" }));
  });

  it("does not save invalid NFC payloads", async () => {
    const fetch = stubInspectionLogFetch();
    window.history.pushState({}, "", "/guard/main/inspection-nfc?payload=not-json");

    render(<GuardInspectionNfcScreen />);

    expect(await screen.findByText("QR 코드 내용을 읽을 수 없습니다.")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("/api/inspection/logs", expect.objectContaining({ method: "POST" }));
  });
});
