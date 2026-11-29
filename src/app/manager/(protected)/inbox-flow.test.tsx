import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ManagerPage from "./page";
vi.mock("next/link", () => ({ default: ({ children, href, onNavigate }: {children: React.ReactNode; href: string; onNavigate?: () => void}) =>
  <a href={href} onClick={e => { e.preventDefault(); onNavigate?.(); }}>{children}</a> }));
it("opens unread reports, consumes only the selected link and lists the rest on return", async () => {
  const create = (title: string, path: string) => ({ title, body: "내용", data: {url: "/manager/auth?next=" + encodeURIComponent(path)}, close: vi.fn() });
  const notes = [create("휴가", "/manager/leave/a"), create("보고", "/manager/inspection/special-remarks/b"), create("교육", "/guard/main/safety")];
  const worker = Object.assign(new EventTarget(), { getRegistration: async (scope: string) => scope === "/manager/" ? {
    scope: location.origin + scope, getNotifications: async () => notes.filter(n => !n.close.mock.calls.length),
  } : undefined });
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {serviceWorker: worker}));
  vi.stubGlobal("fetch", vi.fn(async () => ({ok: false, json: async () => ({error: "테스트"})})));
  try {
    const first = render(<ManagerPage />);
    const list = within(await screen.findByRole("dialog"));
    expect(list.getAllByRole("link")).toHaveLength(2);
    const leave = list.getByRole("link", { name: /휴가/ });
    expect(leave).toHaveAttribute("href", "/manager/leave/a");
    fireEvent.click(leave);
    first.unmount();
    const second = render(<ManagerPage />);
    const remaining = within(await screen.findByRole("dialog")).getAllByRole("link");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toHaveAttribute("href", "/manager/inspection/special-remarks/b");
    second.unmount();
  } finally { vi.unstubAllGlobals(); }
});
