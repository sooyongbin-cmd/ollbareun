"use client";

import { useEffect } from "react";
import { rememberGuardReviewCapability } from "./guard-native-review";

export default function GuardNativeReviewContext() {
  useEffect(() => {
    try {
      rememberGuardReviewCapability(window.location.href, document.referrer, window.sessionStorage);
    } catch {
      // Storage restrictions must not block the guard app.
    }
  }, []);
  return null;
}
