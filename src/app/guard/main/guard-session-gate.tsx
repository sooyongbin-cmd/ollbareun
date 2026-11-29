"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import ProcessingModal from "@/components/modals/processing-modal";
import {
  clearStoredGuardSession,
  readStoredGuardSession,
  writeStoredGuardSession,
} from "../guard-session-storage";

export default function GuardSessionGate() {
  const isHome = usePathname() === "/guard/main";
  return <SessionCheck key={isHome ? "home" : "detail"} showProgress={isHome} />;
}

function SessionCheck({ showProgress }: { showProgress: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(true);

  useEffect(() => {
    const storedSession = readStoredGuardSession<{
      employee: { id: string };
    }>({ touch: true });

    if (!storedSession) {
      router.replace("/guard");
      return;
    }

    const durableSession = storedSession;
    let active = true;

    async function validateStoredSession() {
      try {
        const response = await fetch("/api/guard/session");

        if (!active) return;

        if (response.status === 401 || response.status === 403 || response.status === 404) {
          clearStoredGuardSession();
          router.replace("/guard");
          return;
        }

        if (!response.ok) {
          return;
        }

        const payload = (await response.json()) as {
          session?: Record<string, unknown>;
        };
        if (active && payload.session) {
          writeStoredGuardSession({
            ...durableSession,
            ...payload.session,
          });
        }
      } catch {
        // Preserve the durable session during temporary network failures.
      } finally {
        if (active) setPending(false);
      }
    }

    void validateStoredSession();

    return () => {
      active = false;
    };
  }, [router]);

  return showProgress && pending ? <ProcessingModal isOpen message="처리중..." /> : null;
}
