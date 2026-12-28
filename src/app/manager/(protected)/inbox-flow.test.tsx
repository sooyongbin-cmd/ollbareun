import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ManagerPage from "./page";
vi.mock("next/link", () => ({ default: ({ children, href, onNavigate }: {children: React.ReactNode; href: string; onNavigate?: () => void}) =>
  <a href={href} onClick={e => { e.preventDefault(); onNavigate?.(); }}>{children}</a> }));
it("opens unread reports, consumes only the selected link and lists the rest on return", async () => {
  const create = (title: string, path: string) => ({ title, body: "내용", data: {url: "/manager/auth?next=" + encodeURIComponent(path)}, close: vi.fn() });
  const notes = [create("휴가", "/manager/leave/a"), create("보고", "/manager/inspection/special-remarks/b"), create("교육", "/guard/main/safety")];
  const worker = Object.assign(new EventTarget(), { getRegistration: async (scope: string) => scope === "/manager/" ? {
    scope: location.origin + scope, getNotifications: async () => notes,
  } : undefined });
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {serviceWorker: worker}));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/reads") ? Response.json({paths: notes[0].close.mock.calls.length ? ["/manager/leave/a"] : []}) : Response.json({}, {status: 503})));
  try {
    const first = render(<ManagerPage />);
    const list = within(await screen.findByRole("dialog"));
    expect(list.getAllByRole("link")).toHaveLength(2);
    const leave = list.getByRole("link", { name: /휴가/ });
    expect(leave).toHaveAttribute("href", "/manager/leave/a?notification=1");
    fireEvent.click(leave);
    first.unmount();
    const second = render(<ManagerPage />);
    const remaining = within(await screen.findByRole("dialog")).getAllByRole("link");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toHaveAttribute("href", "/manager/inspection/special-remarks/b?notification=1");
    second.unmount();
  } finally { vi.unstubAllGlobals(); }
});

it("closes only server-confirmed read notifications from both manager registrations", async () => {
  const create = (title: string, path: string) => ({
    title, body: "내용", data: { url: "/manager/auth?next=" + encodeURIComponent(path) }, close: vi.fn(),
  });
  const readPath = "/manager/leave/a";
  const stale = create("확인된 휴가", readPath);
  const duplicate = create("중복 휴가", readPath);
  const unread = create("미확인 보고", "/manager/inspection/special-remarks/b");
  const education = create("교육", "/guard/main/safety");
  const otherOrigin = create("외부", readPath);
  otherOrigin.data.url = "https://example.com/manager/leave/a";
  const worker = Object.assign(new EventTarget(), {
    getRegistration: async (scope: string) => scope === "/manager/" ? {
      scope: location.origin + scope, getNotifications: async () => [stale, unread, education, otherOrigin],
    } : scope === "/" ? {
      scope: location.origin + "/", getNotifications: async () => [duplicate],
    } : undefined,
  });
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { serviceWorker: worker }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/reads")
    ? Response.json({ paths: [readPath] }) : Response.json({}, { status: 503 })));
  try {
    // Simulate a browser refusing one close attempt. The other duplicate must
    // still close, and unread notifications must stay visible.
    stale.close.mockImplementationOnce(() => { throw new Error("close failed"); });
    const view = render(<ManagerPage />);
    const list = within(await screen.findByRole("dialog"));
    expect(list.getAllByRole("link")).toHaveLength(1);
    expect(list.getByRole("link", { name: /미확인 보고/ })).toBeInTheDocument();
    expect(stale.close).toHaveBeenCalledTimes(1);
    expect(duplicate.close).toHaveBeenCalledTimes(1);
    expect(unread.close).not.toHaveBeenCalled();
    expect(education.close).not.toHaveBeenCalled();
    expect(otherOrigin.close).not.toHaveBeenCalled();
    // A later focus refresh retries the remaining server-confirmed read item.
    fireEvent.focus(window);
    await waitFor(() => expect(stale.close).toHaveBeenCalledTimes(2));
    expect(unread.close).not.toHaveBeenCalled();
    view.unmount();
  } finally { vi.unstubAllGlobals(); }
});

it("does not close notifications when the read lookup fails", async () => {
  const note = { title: "휴가", body: "내용", data: { url: "/manager/leave/a" }, close: vi.fn() };
  const worker = Object.assign(new EventTarget(), {
    getRegistration: async (scope: string) => scope === "/manager/" ? {
      scope: location.origin + scope, getNotifications: async () => [note],
    } : undefined,
  });
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { serviceWorker: worker }));
  const lookup = vi.fn(async (url: string) => Response.json({}, { status: url.endsWith("/reads") ? 500 : 503 }));
  vi.stubGlobal("fetch", lookup);
  try {
    const view = render(<ManagerPage />);
    await waitFor(() => expect(lookup).toHaveBeenCalledWith("/api/manager/notifications/reads", expect.anything()));
    expect(note.close).not.toHaveBeenCalled();
    view.unmount();
  } finally { vi.unstubAllGlobals(); }
});

it("continues closing duplicate notifications after a selected close fails and retries on home return", async () => {
  const readPath = "/manager/leave/a";
  const make = (title: string, url: string) => ({ title, body: "내용", data: { url }, close: vi.fn() });
  const stale = make("휴가 신청", "/manager/auth?next=" + encodeURIComponent(readPath));
  const duplicate = make("중복 휴가", readPath);
  const unrelated = make("다른 휴가", "/manager/leave/b");
  const lateDuplicate = make("나중에 도착한 휴가", readPath);
  let read = false;
  const managerNotes = [stale, unrelated];
  const worker = Object.assign(new EventTarget(), {
    getRegistration: async (scope: string) => scope === "/manager/" ? {
      scope: location.origin + scope, getNotifications: async () => managerNotes,
    } : scope === "/" ? {
      scope: location.origin + "/", getNotifications: async () => [duplicate],
    } : undefined,
  });
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { serviceWorker: worker }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/reads")
    ? Response.json({ paths: read ? [readPath] : [] }) : Response.json({}, { status: 503 })));
  try {
    stale.close.mockImplementationOnce(() => { throw new Error("close failed"); });
    const first = render(<ManagerPage />);
    const list = within(await screen.findByRole("dialog"));
    expect(list.getAllByRole("link")).toHaveLength(2);
    const selected = list.getByRole("link", { name: /휴가 신청/ });
    expect(selected).toHaveAttribute("href", readPath + "?notification=1");
    fireEvent.click(selected);
    expect(stale.close).toHaveBeenCalledTimes(1);
    expect(duplicate.close).toHaveBeenCalledTimes(1);
    expect(unrelated.close).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    first.unmount();

    // The detail route has now persisted the read marker. Returning home
    // retries any close the OS did not honor, even if it didn't throw.
    read = true;
    const second = render(<ManagerPage />);
    const remaining = within(await screen.findByRole("dialog"));
    expect(remaining.getAllByRole("link")).toHaveLength(1);
    expect(remaining.getByRole("link", { name: /다른 휴가/ })).toBeInTheDocument();
    expect(stale.close).toHaveBeenCalledTimes(2);
    expect(unrelated.close).not.toHaveBeenCalled();

    // A delayed duplicate push for the same read detail is also removed on
    // the service worker's notification-received refresh.
    managerNotes.push(lateDuplicate);
    worker.dispatchEvent(new MessageEvent("message", { data: { type: "PUSH_NOTIFICATION_RECEIVED" } }));
    await waitFor(() => expect(lateDuplicate.close).toHaveBeenCalledTimes(1));
    expect(unrelated.close).not.toHaveBeenCalled();
    second.unmount();
  } finally { vi.unstubAllGlobals(); }
});
