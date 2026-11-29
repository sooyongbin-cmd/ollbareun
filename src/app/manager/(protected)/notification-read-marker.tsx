"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

export default function NotificationReadMarker() {
  const path = usePathname();
  const fromNotification = useSearchParams().get("notification") === "1";
  useEffect(() => {
    if (!fromNotification || !path) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    let delay = 2000;
    async function save() {
      try {
        const response = await fetch("/api/manager/notifications/reads", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "read", paths: [path] }), keepalive: true,
        });
        if (response.ok || response.status < 500) return;
      } catch { /* Retry transient connection failures while the detail is open. */ }
      if (active) {
        retry = setTimeout(save, delay);
        delay = Math.min(delay * 2, 60000);
      }
    }
    void save();
    return () => { active = false; clearTimeout(retry); };
  }, [path, fromNotification]);
  return null;
}
