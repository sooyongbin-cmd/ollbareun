import { clearStoredGuardSession, writeStoredGuardSession } from "../../guard-session-storage";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import GuardNfcEntryPage from "../inspection-nfc/page";
import styles from "../inspection-nfc/page.module.css";
import GuardWorkPage from "./page";

describe("guard work page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/guard/main/work");
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.sessionStorage.setItem(
      "ollbareun.guard.session",
      JSON.stringify({
        employee: { id: "emp-1", name: "홍길동", role: "경비원" },
        worksite: { id: "work-1", name: "본사" },
      }),
    );
  });

  it("shows the cleaner-specific NFC title through the main work route", async () => {
    window.sessionStorage.setItem("ollbareun.guard.session", JSON.stringify({
      employee: { id: "emp-1", name: "테스트 근무자", role: "미화원" },
      worksite: { id: "work-1", name: "테스트 근무지" },
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ sites: [], logs: [] })));
    render(<GuardWorkPage />);
    expect(await screen.findByRole("heading", { name: "청소구역(NFC 태깅)" })).toBeInTheDocument();
  });

  it("reloads the patrol screen from a checkpoint after cancelling iOS NFC", async () => {
    let finishScan: (result: { records: string[]; cancelled: boolean }) => void = () => {};
    const scanTag = vi.fn(() => new Promise<{ records: string[]; cancelled: boolean }>((resolve) => {
      finishScan = resolve;
    }));
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { OlbareumWorker: { scanTag } } });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      sites: [{ id: "site-1", name: "정문", worksite_id: "work-1" }],
      logs: [],
    })));
    const reload = vi.spyOn(window.history, "go").mockImplementation(() => {});

    render(<GuardWorkPage />);

    await waitFor(() => expect(screen.getByText("NFC 태그를 가까이 대세요.")).toHaveClass(styles.nfcReading));
    expect(scanTag).toHaveBeenCalledTimes(1);
    const checkpoint = await screen.findByRole("button", { name: "정문 · 점검 화면 다시 불러오기" });
    expect(checkpoint).toBeDisabled();

    await act(async () => finishScan({ records: [], cancelled: true }));
    const cancelled = await screen.findByText("NFC 읽기가 취소되었습니다. 점검지를 터치해 다시 시도해 주세요.");
    expect(cancelled).not.toHaveClass(styles.nfcReading);
    expect(scanTag).toHaveBeenCalledTimes(1);
    expect(checkpoint).toBeEnabled();
    fireEvent.click(checkpoint);
    expect(reload).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("shows missing assignment guidance and does not load inspection lists without a worksite", () => {
    window.sessionStorage.setItem("ollbareun.guard.session", JSON.stringify({
      employee: { id: "emp-1", name: "테스트 근무자", role: "경비원" },
    }));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<GuardWorkPage />);
    expect(screen.getByText("배정된 근무지 정보가 없습니다.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches only the worker list once per mount, preserving errors and fresh reload", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "권한 없음" }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ sites: [{ id: "site-1", name: "정문", worksite_id: "work-1" }], logs: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const first = render(<GuardWorkPage />);
    expect(await screen.findByText("현장 점검 목록을 불러오지 못했습니다.")).toBeInTheDocument();
    first.unmount();
    render(<GuardWorkPage />);
    expect(await screen.findByRole("article", { name: "정문 미완료" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url, options] of fetchMock.mock.calls) {
      expect(url).toBe("/api/guard/inspection?worksiteId=work-1");
      expect(options).toMatchObject({ cache: "no-store" });
    }
  });

  it("revisits with the cached list and a delayed GET cannot erase a confirmed tag", async () => {
    let readTag: ((event: unknown) => void) | null = null;
    vi.stubGlobal("NDEFReader", class {
      set onreading(handler: ((event: unknown) => void) | null) { readTag = handler; }
      onreadingerror = null;
      scan = vi.fn(async () => {});
    });
    const site = { id: "site-1", worksite_id: "work-1", worksite_name: "본사", name: "정문", sort_order: 1 };
    let finish: (response: Response) => void = () => {};
    const delayed = new Promise<Response>((resolve) => { finish = resolve; });
    let listCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/guard/inspection?")) return ++listCalls === 1
        ? Response.json({ sites: [site], logs: [] }) : delayed;
      if (url === "/api/inspection/sites/site-1") return Response.json({ site });
      if (url === "/api/inspection/logs") {
        return Response.json({ log: { inspection_site_id: site.id, worksite_id: site.worksite_id, inspected_at: new Date().toISOString() } });
      }
      return Response.json({}, { status: 404 });
    }));
    const first = render(<GuardWorkPage />);
    await screen.findByRole("article", { name: "정문 미완료" });
    first.unmount();
    const second = render(<GuardWorkPage />);
    expect(screen.getByRole("article", { name: "정문 미완료" })).toBeInTheDocument();
    const tagEvent = { message: { records: [{ recordType: "url", data: "https://www.olbareum.com/guard/main/inspection-nfc?s=site-1" }] } };
    act(() => readTag?.(tagEvent));
    fireEvent.click(await screen.findByRole("button", { name: /^완료$/ }));
    expect(screen.getByRole("article", { name: "정문 체크 완료" })).toBeInTheDocument();
    await act(async () => finish(Response.json({ sites: [site], logs: [] })));
    expect(screen.getByRole("article", { name: "정문 체크 완료" })).toBeInTheDocument();
    second.unmount();
  });

  it("keeps transient failures visible but removes cached rows on denied access and logout", async () => {
    const site = { id: "site-1", worksite_id: "work-1", name: "정문" };
    let status = 200;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ sites: [site], logs: [] }, { status })));
    const first = render(<GuardWorkPage />);
    await screen.findByRole("article", { name: "정문 미완료" });
    first.unmount();
    status = 503;
    const second = render(<GuardWorkPage />);
    expect(screen.getByRole("article", { name: "정문 미완료" })).toBeInTheDocument();
    await screen.findByText("최신 점검 목록을 불러오지 못했습니다. 이전 목록을 표시합니다.");
    second.unmount();
    status = 403;
    const third = render(<GuardWorkPage />);
    expect(screen.getByRole("article", { name: "정문 미완료" })).toBeInTheDocument();
    await screen.findByText("현장 점검 목록을 불러오지 못했습니다.");
    expect(screen.queryByRole("article", { name: "정문 미완료" })).not.toBeInTheDocument();
    third.unmount();
    status = 200;
    render(<GuardWorkPage />);
    await screen.findByRole("article", { name: "정문 미완료" });
    act(() => clearStoredGuardSession());
    expect(screen.queryByRole("article", { name: "정문 미완료" })).not.toBeInTheDocument();
  });

  it("does not display another worksite's cached list or accept its late response", async () => {
    let finish: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("work-1")
      ? pending
      : Response.json({ sites: [{ id: "site-2", worksite_id: "work-2", name: "새 근무지" }], logs: [] })));
    render(<GuardWorkPage />);
    act(() => writeStoredGuardSession({ employee: { id: "emp-1", name: "홍길동" }, worksite: { id: "work-2" } }));
    await screen.findByRole("article", { name: "새 근무지 미완료" });
    await act(async () => finish(Response.json({ sites: [{ id: "site-1", worksite_id: "work-1", name: "이전 근무지" }], logs: [] })));
    expect(screen.queryByRole("article", { name: "이전 근무지 미완료" })).not.toBeInTheDocument();
  });

  it("renders the Figma checkpoint layout and standardizes every Frame 60 label", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/guard/inspection?worksiteId=work-1") {
        return Response.json({
          sites: [
            { id: "site-1", name: "정문", worksite_id: "work-1" },
            { id: "site-2", name: "후문", worksite_id: "work-1" },
            { id: "site-3", name: "주차장", worksite_id: "work-1" },
          ],
          logs: [
            {
              inspection_site_id: "site-1",
              employee_id: "emp-1",
              worksite_id: "work-1",
              inspected_at: new Date().toISOString(),
            },
          ],
        });
      }

      return Response.json({}, { status: 404 });
    }));

    render(<GuardWorkPage />);

    expect(await screen.findByRole("heading", { name: "순찰(NFC 태깅)" })).toBeInTheDocument();
    expect(screen.getByText("1/3완료 (33%)")).toBeInTheDocument();
    expect(screen.getByText("근무지")).toBeInTheDocument();
    expect(screen.getByText("본사")).toBeInTheDocument();
    expect(screen.getByText(/✓ 휴대폰 케이스에 교통카드나 다른 카드가/)).toBeInTheDocument();
    expect(screen.getByText(/있으면 인식이 안 될 수 있습니다\./)).toBeInTheDocument();
    expect(screen.getByText("✓ 화면이 켜진 상태에서 태그에 가까이 대주세요.")).toBeInTheDocument();

    const completedCard = await screen.findByRole("article", { name: "정문 체크 완료" });
    expect(within(completedCard).getByText("체크 완료")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "후문 미완료" })).toBeInTheDocument();
  });

  it.each([
    { launch: "Android app", duplicate: false },
    { launch: "Android app", duplicate: true },
    { launch: "iPhone Safari", duplicate: false },
    { launch: "iPhone Safari", duplicate: true },
  ])("processes an NFC URL from $launch (duplicate: $duplicate)", async ({ launch, duplicate }) => {
    const tagPath = "/guard/main/inspection-nfc";
    const site = { id: "site-1", name: "정문", worksite_id: "work-1", worksite_name: "본사" };
    window.history.replaceState({}, "", `${tagPath}?s=site-1`);
    if (launch === "iPhone Safari") {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
      );
    } else {
      vi.spyOn(document, "referrer", "get").mockReturnValue("android-app://guard.ollbareun.vercel.app");
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      switch (String(input)) {
        case "/api/guard/inspection?worksiteId=work-1":
          return Response.json({ sites: [site], logs: duplicate ? [{
            inspection_site_id: site.id,
            employee_id: "emp-1",
            worksite_id: site.worksite_id,
            inspected_at: new Date().toISOString(),
          }] : [] });
        case "/api/inspection/sites/site-1":
          return Response.json({ site });
        case "/api/inspection/logs":
          expect(init?.method).toBe("POST");
          return duplicate
            ? Response.json({ error: "오늘 이미 점검을 완료한 점검지입니다." }, { status: 400 })
            : Response.json({ log: {} });
        default:
          return Response.json({}, { status: 404 });
      }
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GuardNfcEntryPage />);

    expect(screen.getByRole("heading", { name: "순찰(NFC 태깅)" })).toBeInTheDocument();
    const dialog = await screen.findByRole("dialog", { name: "NFC 점검" });
    expect(await within(dialog).findByText(
      duplicate ? "오늘 이미 점검을 완료한 점검지입니다." : "NFC 태그 점검이 저장되었습니다.",
    )).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: duplicate ? /^닫기$/ : /^완료$/ }));
    expect(screen.getByRole("article", { name: "정문 체크 완료" })).toBeInTheDocument();
    expect(screen.getByText("1/1완료 (100%)")).toBeInTheDocument();
    expect(window.location.pathname).toBe(tagPath);
    expect(window.location.search).toBe("");
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  });

  it("keeps the loaded list and handles another tag after closing the success dialog", async () => {
    let readTag: ((event: unknown) => void) | undefined;
    vi.stubGlobal("NDEFReader", class {
      set onreading(handler: (event: unknown) => void) { readTag = handler; }
      onreadingerror = null;
      scan = vi.fn(async () => {});
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/guard/inspection?worksiteId=work-1") {
        return Response.json({ sites: [
          { id: "site-1", name: "정문", worksite_id: "work-1" },
          { id: "site-2", name: "후문", worksite_id: "work-1" },
        ], logs: [] });
      }
      if (url === "/api/inspection/sites/site-1") {
        return Response.json({ site: { id: "site-1", worksite_id: "work-1", worksite_name: "본사", name: "정문" } });
      }
      if (url === "/api/inspection/logs" && init?.method === "POST") {
        const count = fetchMock.mock.calls.filter(([, options]) => options?.method === "POST").length;
        return count === 1
          ? Response.json({ log: {} })
          : Response.json({ error: "오늘 이미 점검을 완료한 점검지입니다." }, { status: 400 });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const reload = vi.spyOn(window.history, "go").mockImplementation(() => {});

    render(<GuardWorkPage />);
    await screen.findByRole("article", { name: "정문 미완료" });
    const tagEvent = { message: { records: [{
      recordType: "url",
      data: "https://www.olbareum.com/guard/main/inspection-nfc?s=site-1",
    }] } };
    expect(readTag).toBeDefined();
    act(() => readTag?.(tagEvent));
    fireEvent.click(await screen.findByRole("button", { name: /^완료$/ }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "정문 체크 완료" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "후문 미완료" })).toBeInTheDocument();
    expect(screen.getByText("1/2완료 (50%)")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();

    act(() => readTag?.(tagEvent));
    expect(await screen.findByText("오늘 이미 점검을 완료한 점검지입니다.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/guard/inspection?worksiteId=work-1")).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/inspection/sites" || url === "/api/inspection/logs?worksiteId=work-1")).toHaveLength(0);
  });
});
