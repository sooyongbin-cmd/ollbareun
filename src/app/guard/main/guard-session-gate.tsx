"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import ProcessingModal from "@/components/modals/processing-modal";
import {
  clearStoredGuardSession,
  consumeFreshGuardLogin,
  hasFreshGuardLogin,
  readStoredGuardSession,
  writeStoredGuardSession,
} from "../guard-session-storage";

export default function GuardSessionGate() {
  const isHome = usePathname() === "/guard/main";
  // The layout persists during in-app navigation. Only the first validated
  // session is blocking on HOME; later returns refresh the durable snapshot.
  const [hasValidatedSession, setHasValidatedSession] = useState(false);
  return <SessionCheck key={isHome ? "home" : "detail"} showProgress={isHome && !hasValidatedSession} onValidated={setHasValidatedSession} />;
}

function SessionCheck({ showProgress, onValidated }: { showProgress: boolean; onValidated: (validated: boolean) => void }) {
  const router = useRouter();
  // Fresh server-authenticated login data can paint immediately; an app
  // reload or a deep link has no in-memory hint and still blocks validation.
  const [pending, setPending] = useState(() => !hasFreshGuardLogin());

  useEffect(() => {
    const storedSession = readStoredGuardSession<{
      employee: { id: string };
      createdAt?: string;
    }>({ touch: true });

    if (!storedSession) {
      onValidated(false);
      router.replace("/guard");
      return;
    }

    const durableSession = storedSession;
    let active = true;
    consumeFreshGuardLogin();

    function stillCurrentSession() {
      const current = readStoredGuardSession();
      return active && current?.employee?.id === durableSession.employee.id
        && current.createdAt === durableSession.createdAt;
    }

    async function validateStoredSession() {
      try {
        const response = await fetch("/api/guard/session");

        if (!stillCurrentSession()) return;

        if (response.status === 401 || response.status === 403 || response.status === 404) {
          onValidated(false);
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
        if (stillCurrentSession() && payload.session) {
          writeStoredGuardSession({
            ...durableSession,
            ...payload.session,
          });
          onValidated(true);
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
  }, [router, onValidated]);

  return showProgress && pending ? <ProcessingModal isOpen message="처리중..." /> : null;
}
