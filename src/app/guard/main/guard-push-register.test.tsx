import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GuardPushRegister from "./guard-push-register";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/guard/main",
}));

const guardSessionStorageKey = "ollbareun.guard.session";
const guardPushRegistrationStorageKey = "ollbareun.guard.pushRegistration";

type MockSubscription = {
  endpoint: string;
  toJSON: () => {
    endpoint: string;
    keys: {
      p256dh: string;
      auth: string;
    };
  };
};

function createSubscription(endpoint: string): MockSubscription {
  return {
    endpoint,
    toJSON: () => ({
      endpoint,
      keys: {
        p256dh: "p256dh-key",
        auth: "auth-secret",
      },
    }),
  };
}

function writeGuardSession(employeeId = "employee-1") {
  window.sessionStorage.setItem(
    guardSessionStorageKey,
    JSON.stringify({
      employee: { id: employeeId },
    }),
  );
}

async function runPushRegistration() {
  render(<GuardPushRegister />);

  await act(async () => {
    vi.advanceTimersByTime(1500);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("GuardPushRegister", () => {
  const originalVapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  let fetchMock: ReturnType<typeof vi.fn>;
  let registerMock: ReturnType<typeof vi.fn>;
  let getSubscriptionMock: ReturnType<typeof vi.fn>;
  let subscribeMock: ReturnType<typeof vi.fn>;
  let serviceWorkerMessageHandler: ((event: MessageEvent) => void) | null;

  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
    push.mockReset();
    serviceWorkerMessageHandler = null;
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "AQID";

    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    getSubscriptionMock = vi.fn();
    subscribeMock = vi.fn();
    registerMock = vi.fn().mockResolvedValue({
      active: { state: "activated" },
      pushManager: {
        getSubscription: getSubscriptionMock,
        subscribe: subscribeMock,
      },
    });

    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: registerMock,
        addEventListener: vi.fn((type: string, handler: (event: MessageEvent) => void) => {
          if (type === "message") {
            serviceWorkerMessageHandler = handler;
          }
        }),
        removeEventListener: vi.fn(),
      },
    });
    vi.stubGlobal("PushManager", function PushManager() {});
    vi.stubGlobal("Notification", {
      permission: "granted",
      requestPermission: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
    if (originalVapidKey === undefined) {
      delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    } else {
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = originalVapidKey;
    }
  });

  it.each([
    { referrer: "android-app://com.olbareum.worker", userAgent: "Mozilla/5.0" },
    { referrer: "", userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36" },
  ])("automatically requests Android permission at home with referrer '$referrer'", async ({ referrer, userAgent }) => {
    writeGuardSession();
    vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const requestPermission = vi.fn().mockResolvedValue("granted");
    vi.stubGlobal("Notification", { permission: "default", requestPermission });
    getSubscriptionMock.mockResolvedValue(null);
    subscribeMock.mockResolvedValue(createSubscription("https://push.example.test/android"));

    try {
      await runPushRegistration();

      expect(requestPermission).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith("/api/notifications/subscribe", expect.objectContaining({ method: "POST" }));
      expect(screen.queryByRole("button", { name: "알림 켜기" })).not.toBeInTheDocument();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("automatically requests iOS permission and registers the APNs token from home", async () => {
    writeGuardSession();
    const apns = { token: "ab".repeat(32), environment: "production" };
    const registerNotifications = vi.fn().mockResolvedValue(apns);
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: {
        OlbareumWorker: {
          notificationPermission: vi.fn().mockResolvedValue({ status: "prompt" }),
          registerNotifications,
          addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
          consumeEducationTap: vi.fn().mockResolvedValue({ opened: false }),
        },
      },
    });

    await runPushRegistration();

    expect(registerNotifications).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/notifications/subscribe", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ employeeId: "employee-1", apns }),
    }));
    expect(registerMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "알림 켜기" })).not.toBeInTheDocument();
  });

  it.each(["launch", "notificationTap"])("opens safety education from an iOS %s", async (source) => {
    writeGuardSession();
    const consumeEducationTap = vi.fn().mockResolvedValue({ opened: source === "launch" });
    let handleTap: () => void = () => {};
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: {
        OlbareumWorker: {
          notificationPermission: vi.fn().mockResolvedValue({ status: "denied" }),
          consumeEducationTap,
          addListener: vi.fn((event, handler: () => void) => {
            expect(event).toBe("educationTap");
            handleTap = handler;
            return { remove: vi.fn() };
          }),
        },
      },
    });

    await runPushRegistration();
    if (source === "notificationTap") {
      expect(push).not.toHaveBeenCalled();
      consumeEducationTap.mockResolvedValueOnce({ opened: true });
      await act(async () => handleTap());
    }

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/guard/main/safety");
  });

  it("saves a newly created browser subscription when no cache exists", async () => {
    writeGuardSession("employee-1");
    const createdSubscription = createSubscription("https://push.example.test/new-endpoint");
    getSubscriptionMock.mockResolvedValue(null);
    subscribeMock.mockResolvedValue(createdSubscription);

    await runPushRegistration();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/notifications/subscribe",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          employeeId: "employee-1",
          subscription: {
            endpoint: "https://push.example.test/new-endpoint",
            keys: {
              p256dh: "p256dh-key",
              auth: "auth-secret",
            },
          },
        }),
      }),
    );
    expect(subscribeMock).toHaveBeenCalledTimes(1);
  });

  it("does not render the push status section", () => {
    render(<GuardPushRegister />);

    expect(screen.queryByText("Push 알림")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "푸시 알림 연결 준비 중" })).not.toBeInTheDocument();
  });

  it.each(["확인", "Close"])("copies hidden push diagnostics only when the blocked modal is confirmed (%s)", async (button) => {
    writeGuardSession("employee-1");
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("Notification", {
      permission: "denied",
      requestPermission: vi.fn(),
    });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
      serviceWorker: {
        ...navigator.serviceWorker,
        getRegistration: vi.fn().mockResolvedValue({
          scope: new URL("/guard/", window.location.origin).href,
          active: { state: "activated" },
          pushManager: { getSubscription: vi.fn().mockResolvedValue(null) },
        }),
      },
      permissions: { query: vi.fn().mockResolvedValue({ state: "denied" }) },
      clipboard: { writeText },
    });

    await runPushRegistration();

    expect(screen.getByRole("heading", { name: "알림 권한 차단됨" })).toBeInTheDocument();
    expect(screen.getByText("설정에서 올바름 근무자의 알림을 허용해 주세요.")).toBeInTheDocument();
    expect(screen.queryByText("알림 진단 정보")).not.toBeInTheDocument();
    expect(screen.queryByText(/Notification\.permission/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "진단 정보 복사" })).not.toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: button }));

    expect(screen.queryByRole("heading", { name: "알림 권한 차단됨" })).not.toBeInTheDocument();
    if (button === "확인") {
      expect(writeText).toHaveBeenCalledExactlyOnceWith(expect.stringContaining([
        "Notification.permission  denied",
        "Permissions API  denied",
        "TWA 감지  미감지",
        "Service Worker (/guard/)  activated",
        "Push 구독  없음",
      ].join("\n")));
    } else {
      expect(writeText).not.toHaveBeenCalled();
    }
  });

  it("skips the server save when the current employee and endpoint were already saved", async () => {
    writeGuardSession("employee-1");
    window.sessionStorage.setItem(
      guardPushRegistrationStorageKey,
      JSON.stringify({
        employeeId: "employee-1",
        endpoint: "https://push.example.test/current-endpoint",
        savedAt: "2026-06-11T00:00:00.000Z",
      }),
    );
    getSubscriptionMock.mockResolvedValue(createSubscription("https://push.example.test/current-endpoint"));

    await runPushRegistration();

    expect(getSubscriptionMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(subscribeMock).not.toHaveBeenCalled();
  });

  it("saves again when the cached endpoint belongs to a different employee", async () => {
    writeGuardSession("employee-2");
    window.sessionStorage.setItem(
      guardPushRegistrationStorageKey,
      JSON.stringify({
        employeeId: "employee-1",
        endpoint: "https://push.example.test/current-endpoint",
        savedAt: "2026-06-11T00:00:00.000Z",
      }),
    );
    getSubscriptionMock.mockResolvedValue(createSubscription("https://push.example.test/current-endpoint"));

    await runPushRegistration();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/notifications/subscribe",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"employeeId":"employee-2"'),
      }),
    );
  });

  it("saves again and refreshes the cache when the endpoint changes", async () => {
    writeGuardSession("employee-1");
    window.sessionStorage.setItem(
      guardPushRegistrationStorageKey,
      JSON.stringify({
        employeeId: "employee-1",
        endpoint: "https://push.example.test/old-endpoint",
        savedAt: "2026-06-11T00:00:00.000Z",
      }),
    );
    getSubscriptionMock.mockResolvedValue(createSubscription("https://push.example.test/new-endpoint"));

    await runPushRegistration();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.sessionStorage.getItem(guardPushRegistrationStorageKey) ?? "{}")).toMatchObject({
      employeeId: "employee-1",
      endpoint: "https://push.example.test/new-endpoint",
    });
  });

  it("ignores malformed cache data and saves the current endpoint", async () => {
    writeGuardSession("employee-1");
    window.sessionStorage.setItem(guardPushRegistrationStorageKey, "{not-json");
    getSubscriptionMock.mockResolvedValue(createSubscription("https://push.example.test/current-endpoint"));

    await runPushRegistration();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("moves to the push payload URL when the in-app reminder modal is confirmed", async () => {
    writeGuardSession("employee-1");
    getSubscriptionMock.mockResolvedValue(createSubscription("https://push.example.test/current-endpoint"));

    const { getByRole } = render(<GuardPushRegister />);

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      serviceWorkerMessageHandler?.(
        new MessageEvent("message", {
          data: {
            type: "PUSH_NOTIFICATION_RECEIVED",
            title: "안전교육 이수 독려 알림",
            body: "안전교육을 이수해주세요.",
            data: { url: "/guard/main/safety" },
          },
        }),
      );
    });

    fireEvent.click(getByRole("button", { name: "확인" }));

    expect(push).toHaveBeenCalledWith("/guard/main/safety");
  });

  it("unsubscribes and creates a new subscription when VAPID key mismatches", async () => {
    writeGuardSession("employee-1");
    
    const unsubscribeMock = vi.fn().mockResolvedValue(true);
    const oldSubscription = {
      endpoint: "https://push.example.test/old-endpoint",
      options: {
        applicationServerKey: new Uint8Array([9, 8, 7]).buffer,
      },
      unsubscribe: unsubscribeMock,
      toJSON: () => ({
        endpoint: "https://push.example.test/old-endpoint",
        keys: { p256dh: "old-p256dh", auth: "old-auth" },
      }),
    };
    
    getSubscriptionMock.mockResolvedValue(oldSubscription);
    const newSubscription = createSubscription("https://push.example.test/new-endpoint");
    subscribeMock.mockResolvedValue(newSubscription);

    await runPushRegistration();

    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
    expect(subscribeMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/notifications/subscribe",
      expect.objectContaining({
        body: expect.stringContaining("https://push.example.test/new-endpoint"),
      }),
    );
  });
});
