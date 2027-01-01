import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GuardSafetyEducationPage from "./page";
import { clearStoredGuardSession, readStoredGuardSession, writeStoredGuardSession } from "../../guard-session-storage";
import { guardEducationCacheKey, readGuardEducationCache } from "../../guard-education-cache";

let completionRows: Array<{
  employee_id: string;
  resource_id: string;
  is_completed: boolean;
  completed_at: string | null;
}> = [];

const fireTitle = "화재 안전 교육";
const patrolTitle = "순찰 안전 교육";

const playerInstances: MockYoutubePlayer[] = [];

class MockYoutubePlayer {
  options: {
    events?: {
      onReady?: (event: { target: MockYoutubePlayer }) => void;
      onPlaybackRateChange?: (event: { data: number; target: MockYoutubePlayer }) => void;
      onStateChange?: (event: { data: number }) => void;
    };
  };

  currentTime = 0;
  duration = 100;
  playbackRate = 1;
  destroy = vi.fn();
  getCurrentTime = vi.fn(() => this.currentTime);
  getDuration = vi.fn(() => this.duration);
  getPlaybackRate = vi.fn(() => this.playbackRate);
  setPlaybackRate = vi.fn((rate: number) => {
    this.playbackRate = rate;
  });
  seekTo = vi.fn((seconds: number) => {
    this.currentTime = seconds;
  });
  playVideo = vi.fn();

  constructor(
    _element: HTMLIFrameElement,
    options: {
      events?: {
        onReady?: (event: { target: MockYoutubePlayer }) => void;
        onPlaybackRateChange?: (event: { data: number; target: MockYoutubePlayer }) => void;
        onStateChange?: (event: { data: number }) => void;
      };
    },
  ) {
    this.options = options;
    playerInstances.push(this);
  }
}

function completionPosts() {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => String(input).endsWith("/api/education/completions") && init?.method === "POST");
}

async function loadInitialYoutubeIframe() {
  fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
  const iframe = await screen.findByTitle(fireTitle);
  fireEvent.load(iframe);
  await waitFor(() => {
    expect(playerInstances).toHaveLength(1);
  });
  return iframe;
}

describe("guard safety education page", () => {
  it("uses the actual clock-in date over the URL and explains a past attendance date", async () => {
    window.history.replaceState({}, "", "/guard/main/safety?workDate=2026-05-25");
    window.sessionStorage.setItem("ollbareun.guard.session", JSON.stringify({ employee: { id: "employee-1" }, attendance: { work_date: "2026-05-26", work_intime: "2026-05-26T00:00:00Z", work_outtime: null } }));
    render(<GuardSafetyEducationPage />);
    await screen.findByText(`${fireTitle} (일일)`);
    expect(fetch).toHaveBeenCalledWith("/api/guard/education/list?workDate=2026-05-26");
    expect(screen.getByText(/출근일 2026-05-26 기준/)).toBeInTheDocument();
  });
  it("filters by attendance date and orders all categories", async () => {
    const rows = [
      { id: "other", title: "기타교재", education_type: "other" },
      { id: "half", title: "반기교재", education_type: "semiannual" },
      { id: "quarter", title: "분기교재", education_type: "quarterly" },
      { id: "month", title: "월별교재", education_type: "monthly" },
      { id: "day", title: "일일교재", education_type: "daily" },
    ].map((row) => ({ ...row, startdate: "2026-05-26", enddate: "2026-05-26", youtube_link: "https://youtu.be/test" }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).includes("/api/guard/education/list")
      ? Response.json({ resources: [...rows, { ...rows[0], id: "expired", title: "지난교재", enddate: "2026-05-25" }, { ...rows[0], id: "future", title: "다음교재", startdate: "2026-05-27", enddate: "2026-05-31" }] })
      : Response.json({ completions: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<GuardSafetyEducationPage />);
    await screen.findByText("일일교재 (일일)");
    expect(within(screen.getByLabelText("안전교육 자료")).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "일일교재 (일일)미이수", "월별교재 (월별)미이수", "분기교재 (분기)미이수", "반기교재 (반기)미이수", "기타교재 (연간)미이수",
    ]);
    expect(screen.queryByText(/지난교재|다음교재/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/guard/education/list?workDate=2026-05-26");
  });
  beforeEach(() => {
    window.history.replaceState({}, "", "/guard/main/safety?workDate=2026-05-26");
    vi.useRealTimers();
    vi.restoreAllMocks();
    playerInstances.length = 0;
    completionRows = [];
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.sessionStorage.setItem(
      "ollbareun.guard.session",
      JSON.stringify({
        employee: { id: "employee-1" },
        attendance: { work_date: "2026-05-25" },
      }),
    );
    vi.stubGlobal("YT", {
      Player: MockYoutubePlayer,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (url.split("?")[0].endsWith("/api/guard/education/list")) {
          return Response.json({
            completions: completionRows,
            resources: [
              {
                id: "resource-1",
                title: fireTitle,
                youtube_link: "https://www.youtube.com/watch?v=fireSafety",
                created_at: "2026-05-27T00:00:00.000Z", education_type: "daily", startdate: "2026-05-26", enddate: "2026-05-26",
              },
              {
                id: "resource-2",
                title: patrolTitle,
                youtube_link: "https://youtu.be/patrolSafety",
                created_at: "2026-05-27T00:00:00.000Z", education_type: "daily", startdate: "2026-05-26", enddate: "2026-05-26",
              },
            ],
          });
        }

        if (url.includes("/api/education/completions")) {
          expect(init?.method).toBe("POST");

          const body = JSON.parse(String(init?.body));
          expect(body).toEqual({
            employeeId: "employee-1",
            resourceId: "resource-1",
            workDate: "2026-05-26",
          });

          completionRows = [{ employee_id: "employee-1", resource_id: "resource-1", is_completed: true, completed_at: "2026-05-27T09:10:00.000Z" }];
          return Response.json({
            completion: {
              employee_id: "employee-1",
              resource_id: "resource-1",
              is_completed: true,
              completed_at: "2026-05-27T09:10:00.000Z",
            },
          });
        }

        return Response.json({}, { status: 404 });
      }),
    );
  });

  it("acknowledges iOS education alerts after the safety list loads", async () => {
    const previous = Object.getOwnPropertyDescriptor(window, "Capacitor");
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      value: { getPlatform: () => "ios", Plugins: { OlbareumWorker: {} } },
    });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      render(<GuardSafetyEducationPage />);
      await screen.findByRole("button", { name: `${fireTitle} (일일)` });
      await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/guard/education/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: "employee-1" }),
      }));
    } finally {
      visibility.mockRestore();
      if (previous) Object.defineProperty(window, "Capacitor", previous);
      else Reflect.deleteProperty(window, "Capacitor");
    }
  });

  it("shows safety education titles and their completion states", async () => {
    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${patrolTitle} (일일)` })).toBeInTheDocument();
    expect(screen.getByText("0/2 완료 (0%)")).toBeInTheDocument();
    expect(screen.getAllByText("미이수")).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "https://www.youtube.com/watch?v=fireSafety" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "https://youtu.be/patrolSafety" })).not.toBeInTheDocument();
  });

  it("shows cache immediately on re-entry and applies the fresh result to the same view", async () => {
    const first = render(<GuardSafetyEducationPage />);
    await screen.findByRole("button", { name: `${fireTitle} (일일)` });
    first.unmount();

    let send!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { send = resolve; })));
    render(<GuardSafetyEducationPage />);
    expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => send(Response.json({
      resources: [{ id: "new", title: "새 교재", youtube_link: "https://youtu.be/new", education_type: "daily", startdate: "2026-05-26", enddate: "2026-05-26" }],
      completions: [{ employee_id: "employee-1", resource_id: "new", is_completed: true }],
    })));
    expect(screen.getByRole("button", { name: "새 교재 (일일)" })).toHaveAttribute("data-completed", "true");
    expect(screen.queryByRole("button", { name: `${fireTitle} (일일)` })).not.toBeInTheDocument();
  });

  it("keeps a cached list on temporary failure but clears it on auth denial", async () => {
    const first = render(<GuardSafetyEducationPage />);
    await screen.findByRole("button", { name: `${fireTitle} (일일)` });
    first.unmount();
    const key = guardEducationCacheKey(readStoredGuardSession(), "2026-05-26")!;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({}, { status: 403 })));
    render(<GuardSafetyEducationPage />);
    expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    await screen.findByText(/이전 조회 결과를 표시합니다/);
    expect(readGuardEducationCache(key, "2026-05-26")).not.toBeNull();
    fireEvent.focus(window);
    await screen.findByText(/안전교육 이용 권한이 없습니다/);
    expect(readGuardEducationCache(key, "2026-05-26")).toBeNull();
    expect(screen.queryByRole("button", { name: `${fireTitle} (일일)` })).not.toBeInTheDocument();
  });

  it("does not accept a late response after logout and a new login", async () => {
    let send!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { send = resolve; }))
      .mockResolvedValue(Response.json({ resources: [], completions: [] })));
    render(<GuardSafetyEducationPage />);
    const oldKey = guardEducationCacheKey(readStoredGuardSession(), "2026-05-26")!;
    act(() => {
      clearStoredGuardSession();
      writeStoredGuardSession({ employee: { id: "employee-2" } }, { newLogin: true });
    });
    await screen.findByText("등록된 안전교육 자료가 없습니다.");
    await act(async () => send(Response.json({ resources: [{ id: "old", title: "이전 직원 교재", youtube_link: "https://youtu.be/old", education_type: "daily", startdate: "2026-05-26", enddate: "2026-05-26" }], completions: [] })));
    expect(screen.queryByText(/이전 직원 교재/)).not.toBeInTheDocument();
    expect(readGuardEducationCache(oldKey, "2026-05-26")).toBeNull();
  });

  it("loads the YouTube SDK only when a video is selected and reuses it on reopen", async () => {
    document.getElementById("youtube-iframe-api")?.remove();
    vi.stubGlobal("YT", undefined);
    render(<GuardSafetyEducationPage />);
    const button = await screen.findByRole("button", { name: `${fireTitle} (일일)` });
    expect(document.getElementById("youtube-iframe-api")).toBeNull();
    fireEvent.click(button);
    const script = document.getElementById("youtube-iframe-api");
    expect(script).not.toBeNull();
    const iframe = await screen.findByTitle(fireTitle);
    fireEvent.load(iframe);
    expect(playerInstances).toHaveLength(0);
    vi.stubGlobal("YT", { Player: MockYoutubePlayer });
    window.onYouTubeIframeAPIReady?.();
    await waitFor(() => expect(playerInstances).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(button);
    expect(document.getElementById("youtube-iframe-api")).toBe(script);
    script?.remove();
  });

  it("opens the selected education video without adding a title inside the video region", async () => {
    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));

    await waitFor(() => {
      const iframeUrl = new URL(screen.getByTitle(fireTitle).getAttribute("src") ?? "");
      expect(`${iframeUrl.origin}${iframeUrl.pathname}`).toBe("https://www.youtube.com/embed/fireSafety");
      expect(iframeUrl.searchParams.get("enablejsapi")).toBe("1");
      expect(iframeUrl.searchParams.get("origin")).toBe(window.location.origin);
    });
    expect(screen.getByRole("dialog")).toHaveClass("w-screen", "max-w-[100vw]");
    expect(screen.getByTitle(fireTitle)).toHaveClass("w-full");
    const videoSection = screen.getByRole("region", { name: "안전교육 영상" });
    expect(within(videoSection).queryByText(fireTitle)).not.toBeInTheDocument();
    expect(screen.getByText(/동영상 길이: 확인 중/)).toBeInTheDocument();
  });

  it("changes the iframe when a safety education item is selected", async () => {
    const user = userEvent.setup();

    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: `${patrolTitle} (일일)` }));

    await waitFor(() => {
      const iframeUrl = new URL(screen.getByTitle(patrolTitle).getAttribute("src") ?? "");
      expect(`${iframeUrl.origin}${iframeUrl.pathname}`).toBe("https://www.youtube.com/embed/patrolSafety");
      expect(iframeUrl.searchParams.get("origin")).toBe(window.location.origin);
    });
  });

  it("shows completed safety education items with a completed state", async () => {
    completionRows = [
      {
        employee_id: "employee-1",
        resource_id: "resource-1",
        is_completed: true,
        completed_at: "2026-05-27T09:10:00.000Z",
      },
    ];

    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${patrolTitle} (일일)` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    expect(screen.getByText("1/2 완료 (50%)")).toBeInTheDocument();
    expect(screen.getByText("이수 완료")).toBeInTheDocument();
  });

  it("waits for the YouTube iframe to load before creating the API player", async () => {
    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
    const iframe = await screen.findByTitle(fireTitle);
    expect(iframe).toHaveAttribute("src", expect.stringContaining("controls=0"));
    expect(screen.queryByRole("button", { name: /^(재생|일시정지)$/ })).toBeNull();
    expect(playerInstances).toHaveLength(0);

    fireEvent.load(iframe);

    await waitFor(() => {
      expect(playerInstances).toHaveLength(1);
    });
  });

  it("refreshes the displayed duration from the YouTube player when the modal opens", async () => {
    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    await loadInitialYoutubeIframe();

    playerInstances[0].duration = 180;
    playerInstances[0].options.events?.onReady?.({ target: playerInstances[0] });

    expect(await screen.findByText(/동영상 길이: 3:00/)).toBeInTheDocument();
  });

  it("forces playback speed back to 1x when the user changes it", async () => {
    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    await loadInitialYoutubeIframe();

    playerInstances[0].options.events?.onReady?.({ target: playerInstances[0] });
    playerInstances[0].options.events?.onPlaybackRateChange?.({ data: 2, target: playerInstances[0] });

    expect(playerInstances[0].setPlaybackRate).toHaveBeenCalledWith(1);
  });

  it("returns the video to the last valid position when the user skips forward", async () => {
    vi.useFakeTimers();
    render(<GuardSafetyEducationPage />);

    await vi.waitFor(() => {
      expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
    fireEvent.load(screen.getByTitle(fireTitle));
    await vi.waitFor(() => expect(playerInstances).toHaveLength(1));

    playerInstances[0].currentTime = 1;
    await vi.advanceTimersByTimeAsync(1000);
    playerInstances[0].currentTime = 2;
    await vi.advanceTimersByTimeAsync(1000);
    playerInstances[0].currentTime = 30;
    await vi.advanceTimersByTimeAsync(1000);

    expect(playerInstances[0].seekTo).toHaveBeenCalledWith(2, true);
    vi.useRealTimers();
  });

  it("does not record completion when the video ends without enough normal watch time", async () => {
    render(<GuardSafetyEducationPage />);

    expect(await screen.findByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    await loadInitialYoutubeIframe();

    playerInstances[0].options.events?.onStateChange?.({ data: 0 });

    expect(completionPosts()).toHaveLength(0);
  });

  it("records completion once after enough 1x watch time and the video ends", async () => {
    vi.useFakeTimers();
    render(<GuardSafetyEducationPage />);

    await vi.waitFor(() => {
      expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
    fireEvent.load(screen.getByTitle(fireTitle));
    await vi.waitFor(() => expect(playerInstances).toHaveLength(1));

    for (let second = 1; second <= 95; second += 1) {
      playerInstances[0].currentTime = second;
      await vi.advanceTimersByTimeAsync(1000);
    }

    playerInstances[0].options.events?.onStateChange?.({ data: 0 });
    playerInstances[0].options.events?.onStateChange?.({ data: 0 });

    await vi.waitFor(() => {
      expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toHaveAttribute("data-completed", "true");
    });
    expect(screen.getByRole("button", { name: `${patrolTitle} (일일)` })).toBeInTheDocument();
    expect(screen.getByText("1/2 완료 (50%)")).toBeInTheDocument();
    expect(screen.queryByText("교육이수 처리가 완료되었습니다.")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(completionPosts()).toHaveLength(1);
    });
    vi.useRealTimers();
  });

  it("keeps confirmed completion in cache if an older in-flight list returns later", async () => {
    vi.useFakeTimers();
    const baseFetch = vi.mocked(fetch).getMockImplementation()!;
    let sendOldList!: (response: Response) => void;
    let listCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/guard/education/list")) {
        listCalls += 1;
        if (listCalls === 2) return new Promise<Response>((resolve) => { sendOldList = resolve; });
        if (listCalls > 2) throw new Error("offline");
      }
      return baseFetch(input, init);
    }));
    render(<GuardSafetyEducationPage />);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument());
    fireEvent.focus(window);
    await vi.waitFor(() => expect(listCalls).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
    fireEvent.load(screen.getByTitle(fireTitle));
    await vi.waitFor(() => expect(playerInstances).toHaveLength(1));
    for (let second = 1; second <= 95; second += 1) {
      playerInstances[0].currentTime = second;
      await vi.advanceTimersByTimeAsync(1000);
    }
    playerInstances[0].options.events?.onStateChange?.({ data: 0 });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toHaveAttribute("data-completed", "true"));
    const cacheId = guardEducationCacheKey(readStoredGuardSession(), "2026-05-26")!;
    expect(readGuardEducationCache(cacheId, "2026-05-26")?.completedResourceIds).toContain("resource-1");
    await act(async () => sendOldList(Response.json({ resources: [], completions: [] })));
    expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toHaveAttribute("data-completed", "true");
    expect(readGuardEducationCache(cacheId, "2026-05-26")?.completedResourceIds).toContain("resource-1");
    vi.useRealTimers();
  });

  it("records completion once when a Shorts-length video loops without ENDED", async () => {
    vi.useFakeTimers();
    render(<GuardSafetyEducationPage />);
    await vi.waitFor(() => {
      expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: `${fireTitle} (일일)` }));
    fireEvent.load(screen.getByTitle(fireTitle));
    await vi.waitFor(() => expect(playerInstances).toHaveLength(1));
    const player = playerInstances[0];
    player.duration = 15;

    for (let time = 0.5; time <= 14.5; time += 0.5) {
      player.currentTime = time;
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(completionPosts()).toHaveLength(0);
    player.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(500);

    await vi.waitFor(() => {
      expect(screen.getByRole("button", { name: `${fireTitle} (일일)` })).toHaveAttribute("data-completed", "true");
      expect(completionPosts()).toHaveLength(1);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    vi.useRealTimers();
  });
});
