import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import EducationAttendancePage from "./education-attendance-page";
import userEvent from "@testing-library/user-event";
afterEach(() => vi.unstubAllGlobals());

it("shows actual work dates after names and highlights only dates different from today", async () => {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    resourceCounts: { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 },
    rows: [
      { employeeId: "e1", employeeName: "심명호", employeeRole: "경비원", workStyle: "격일근무", workDate: yesterday },
      { employeeId: "e2", employeeName: "김철수", employeeRole: "미화원", workStyle: "일반근무", workDate: today },
    ],
  })));
  render(<EducationAttendancePage mode="daily" />);
  await screen.findByText("심명호 (경비,격일)");
  expect(screen.getAllByRole("columnheader").slice(0, 2).map((cell) => cell.textContent)).toEqual(["이름", "출근일"]);
  expect(screen.getByText(yesterday)).toHaveClass("text-yellow-500");
  expect(screen.getByText(today)).not.toHaveClass("text-yellow-500");
  expect(screen.getByText("김철수 (미화,일반)")).toBeInTheDocument();
});

it("shows education reminders on both daily and monthly pages", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ rows: [], summaryRows: [], detailRows: [] })));
  const daily = render(<EducationAttendancePage mode="daily" />);
  expect(screen.getByRole("heading", { name: "일일교육이수" })).toBeInTheDocument();
  expect(screen.getByLabelText("근무일")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "교육알림" })).toBeInTheDocument();
  daily.unmount();
  render(<EducationAttendancePage mode="monthly" />);
  expect(screen.getByRole("button", { name: "교육알림" })).toBeInTheDocument();
});

it("rejects a past work date in a modal without sending reminders", async () => {
  const user = userEvent.setup();
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ rows: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<EducationAttendancePage mode="daily" />);
  fireEvent.change(screen.getByLabelText("근무일"), { target: { value: "2020-01-01" } });
  await user.click(await screen.findByRole("button", { name: "교육알림" }));
  await user.click(screen.getByRole("button", { name: "예" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("근무일을 오늘로 조회한 후 교육알림 처리해주세요.");
  expect(fetchMock.mock.calls.every(([url]) => !String(url).endsWith("/send"))).toBe(true);
});

it("sends to the filtered list and shows the immediate delivery result", async () => {
  const user = userEvent.setup();
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => String(url).endsWith("/send")
    ? Response.json({ notifiedEmployeeIds: ["e1"], unregisteredCount: 0, failedEmployees: [] })
    : Response.json({ resourceCounts: { daily: 1, monthly: 0, quarterly: 0, semiannual: 0, other: 0 }, rows: [
      { employeeId: "e1", employeeName: "홍길동", employeeRole: "경비원", workStyle: "격일근무", workDate: "2026-10-07", daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 },
      { employeeId: "e2", employeeName: "김철수", employeeRole: "미화원", workStyle: "일반근무", workDate: "2026-10-07", daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 },
    ] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<EducationAttendancePage mode="daily" />);
  await screen.findByText("홍길동 (경비,격일)", { selector: "td" });
  await user.type(screen.getByLabelText("이름"), "홍길동");
  await user.click(screen.getByRole("button", { name: "교육알림" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("현재 조회된 직원중 미이수자에게 교육이수 알림을 보낼까요?");
  expect(fetchMock.mock.calls.every(([url]) => !String(url).endsWith("/send"))).toBe(true);
  await user.click(screen.getByRole("button", { name: "아니오" }));
  expect(fetchMock.mock.calls.every(([url]) => !String(url).endsWith("/send"))).toBe(true);
  await user.click(screen.getByRole("button", { name: "교육알림" }));
  await user.click(screen.getByRole("button", { name: "예" }));
  expect(await screen.findByText("교육알림을 1명에게 전송했습니다.")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith("/api/education/reminders/send", expect.objectContaining({
    method: "POST", body: JSON.stringify({ workDate: (screen.getByLabelText("근무일") as HTMLInputElement).value, employeeIds: ["e1"] }),
  }));
});
it("shows daily O/X marks, plain category headers and a dash for no subjects", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    resourceCounts: { daily: 2, monthly: 0, quarterly: 1, semiannual: 0, other: 2 },
    rows: [{ employeeId: "e", employeeName: "홍길동", employeeRole: "경비원", workStyle: "격일근무", workDate: "2026-10-07", daily: 1, monthly: 0, quarterly: 1, semiannual: 0, other: 0 }],
  })));
  render(<EducationAttendancePage mode="daily" />);
  const name = await screen.findByText("홍길동 (경비,격일)", { selector: "td" });
  const row = name.closest("tr")!;
  expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["홍길동 (경비,격일)", "2026-10-07", "O", "-", "O", "-", "X"]);
  expect(within(row).getByText("X")).toHaveStyle({ color: "#dc2626" });
  expect(within(row).getAllByText("O").every(mark => mark.classList.contains("text-foreground"))).toBe(true);
  for (const title of ["일일", "월별", "분기", "반기", "연간"]) {
    expect(screen.getByRole("columnheader", { name: title })).toBeInTheDocument();
  }
});

it("renders daily subject columns and completes only the selected subject on its attendance date", async () => {
  const user = userEvent.setup();
  const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit" }).format(new Date());
  const workDate = `${month}-03`;
  let completedDaily = false;
  const fetchMock = vi.fn(async (url: RequestInfo | URL, _options?: RequestInit) => {
    if (String(url).endsWith("/complete")) {
      completedDaily = true;
      return Response.json({});
    }
    return Response.json({
    resourceCounts: { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 }, summaryRows: [],
    dailySubjects: [{ id: "d1", title: "일일1" }, { id: "d2", title: "일일2" }, { id: "d3", title: "일일3" }],
    detailRows: [{ employeeId: "e", employeeName: "홍길동", workDate, subjects: [{ resourceId: "d1", isCompleted: true }, { resourceId: "d2", isCompleted: completedDaily }, { resourceId: "d3", isCompleted: null }] }],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<EducationAttendancePage mode="monthly" />);
  const name = await screen.findByText("홍길동", { selector: "td" });
  const row = name.closest("tr")!;
  expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["홍길동", workDate, "O", "X", "-"]);
  expect(screen.getByRole("columnheader", { name: "일일1" })).toBeInTheDocument();
  expect(screen.getByRole("columnheader", { name: "일일2" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: `홍길동 근무자 일일2 미이수 처리 (${workDate})` }));
  await user.click(screen.getByRole("button", { name: "이수처리" }));
  await screen.findByText("처리되었습니다.");
  expect(fetchMock).toHaveBeenCalledWith("/api/manager/safety-education/complete", expect.objectContaining({ body: JSON.stringify({ employeeId: "e", educationType: "daily", yearMonth: month, workDate, resourceId: "d2" }) }));
  await user.click(screen.getByRole("button", { name: "확인" }));
  await waitFor(() => expect(within(screen.getByText("홍길동", { selector: "td" }).closest("tr")!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["홍길동", workDate, "O", "O", "-"]));
});

it("keeps the daily fraction and shows monthly O/X marks with the completion action", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    resourceCounts: { daily: 2, monthly: 0, quarterly: 1, semiannual: 0, other: 1 },
    summaryRows: [{ employeeId: "e", employeeName: "홍길동", monthly: 0, quarterly: 1, semiannual: 0, other: 0 }],
    detailRows: [
      { employeeId: "e", employeeName: "", workDate: "2026-10-01", subjects: [{ resourceId: "d1", isCompleted: true }, { resourceId: "d2", isCompleted: null }] },
      { employeeId: "e", employeeName: "", workDate: "2026-10-02", subjects: [{ resourceId: "d1", isCompleted: false }, { resourceId: "d2", isCompleted: false }] },
    ],
  })));
  render(<EducationAttendancePage mode="monthly" />);
  const name = await screen.findByText("홍길동", { selector: "td" });
  expect(within(name.closest("tr")!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["홍길동", "1/3", "-", "O", "-", "X"]);
  expect(screen.getByRole("columnheader", { name: "일일" })).toBeInTheDocument();
  expect(screen.getByText("1/3")).toHaveClass("text-destructive");
  expect(screen.getByRole("columnheader", { name: "연간" })).toBeInTheDocument();
  expect(screen.getByText("2/5 40%")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "홍길동 근무자 연간 교육 미이수 처리" })).toHaveStyle({ color: "#dc2626" });
  await user.click(screen.getByRole("button", { name: "홍길동 근무자 연간 교육 미이수 처리" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("연간 교육을 이수처리할까요?");
  await user.click(screen.getByRole("button", { name: "이수처리" }));
  await screen.findByText("처리되었습니다.");
  await user.click(screen.getByRole("button", { name: "확인" }));
  expect(within(name.closest("tr")!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["홍길동", "1/3", "-", "O", "-", "O"]);
  expect(within(name.closest("tr")!).getAllByText("O").every(mark => mark.classList.contains("text-foreground"))).toBe(true);
  expect(screen.getByText("3/5 60%")).toBeInTheDocument();
});

it("notifies only filtered monthly rows with missing periodic subjects, including partially completed categories", async () => {
  const user = userEvent.setup();
  const fetchMock = vi.fn(async (url: RequestInfo | URL, _options?: RequestInit) => String(url).endsWith("/send")
    ? Response.json({ notifiedEmployeeIds: ["partial", "annual"], unregisteredCount: 0, failedEmployees: [] })
    : Response.json({
      resourceCounts: { daily: 1, monthly: 2, quarterly: 1, semiannual: 0, other: 1 },
      summaryRows: [
        { employeeId: "partial", employeeName: "김부분", monthly: 1, quarterly: 1, semiannual: 0, other: 1 },
        { employeeId: "annual", employeeName: "김연간", monthly: 2, quarterly: 1, semiannual: 0, other: 0 },
        { employeeId: "daily", employeeName: "김일일", monthly: 2, quarterly: 1, semiannual: 0, other: 1 },
        { employeeId: "outside", employeeName: "박미이수", monthly: 0, quarterly: 0, semiannual: 0, other: 0 },
      ],
      detailRows: [{ employeeId: "daily", employeeName: "김일일", workDate: "2026-10-01", subjects: [{ resourceId: "d", isCompleted: false }] }],
    }));
  vi.stubGlobal("fetch", fetchMock);
  render(<EducationAttendancePage mode="monthly" />);
  await screen.findByText("김부분", { selector: "td" });
  expect(screen.getByRole("button", { name: "김부분 근무자 월별 교육 미이수 처리" })).toBeInTheDocument();
  await user.type(screen.getByLabelText("이름"), "김");
  await user.click(screen.getByRole("button", { name: "교육알림" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("월별·분기·반기·연간");
  await user.click(screen.getByRole("button", { name: "예" }));
  expect(await screen.findByText("교육알림을 2명에게 전송했습니다.")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith("/api/education/reminders/send", expect.objectContaining({
    method: "POST", body: JSON.stringify({ yearMonth: (screen.getByLabelText("조회년월") as HTMLInputElement).value, employeeIds: ["partial", "annual"] }),
  }));
});
