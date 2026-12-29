const supportedPackage = "guard.ollbareun.vercel.app";
const capabilityKey = "ollbareun.guard.native-review.v1";
const lastRequestKey = "ollbareun.guard.native-review.last-request";
const reviewInterval = 7 * 24 * 60 * 60 * 1000;

export function rememberGuardReviewCapability(href: string, referrer: string, storage: Storage) {
  try {
    const url = new URL(href);
    if (url.searchParams.get("nativeReview") === "1"
      && (referrer === `android-app://${supportedPackage}` || referrer === `android-app://${supportedPackage}/`)) {
      storage.setItem(capabilityKey, supportedPackage);
    }
  } catch {
    // Review support must never interfere with signing in or attendance.
  }
}

export function guardReviewIntent(packageName: string) {
  const fallback = encodeURIComponent(new URL("/guard/main", window.location.origin).href);
  return `intent://request#Intent;scheme=olbareum-review;package=${packageName};S.browser_fallback_url=${fallback};end`;
}

export function requestGuardReviewAfterClockIn(
  action: "출근" | "퇴근",
  successful: boolean,
  launch: (url: string) => void = (url) => window.location.assign(url),
  now = Date.now(),
): boolean {
  if (!successful || action !== "출근" || typeof window === "undefined") return false;
  try {
    if (window.sessionStorage.getItem(capabilityKey) !== supportedPackage) return false;
    const stored = window.localStorage.getItem(lastRequestKey);
    if (stored !== null) {
      const last = Number(stored);
      if (!Number.isFinite(last) || now - last < reviewInterval) return false;
    }
    // Persist the attempt even if Google declines to show the review dialog.
    window.localStorage.setItem(lastRequestKey, String(now));
    launch(guardReviewIntent(supportedPackage));
    return true;
  } catch {
    return false;
  }
}
