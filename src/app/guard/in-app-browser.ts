import { getWorkerIOSPlugin } from "@/lib/worker-ios";
import {
  isInAppBrowserUserAgent,
  isCurrentInAppBrowser,
  isStandaloneApp,
  openInDefaultBrowser,
} from "@/lib/in-app-browser";

export { isInAppBrowserUserAgent, isCurrentInAppBrowser };

export function isAndroidWorkerTwa() {
  // These referrers identify the Android launch surface.
  return typeof document !== "undefined" && (
    document.referrer === "android-app://com.olbareum.worker"
    || document.referrer === "android-app://guard.ollbareun.vercel.app"
  );
}

export function isStandaloneGuardApp() {
  return isStandaloneApp() || isAndroidWorkerTwa() || Boolean(getWorkerIOSPlugin());
}

export async function openGuardInDefaultBrowser() {
  return openInDefaultBrowser("/guard");
}

export function isCurrentGuardInstallBrowser() {
  if (typeof navigator === "undefined") return false;

  const ua = navigator.userAgent;
  return /\b(?:Chrome|CriOS|Edg(?:A|iOS)?|SamsungBrowser)\//i.test(ua)
    && !/\b(?:OPR|Opera|Vivaldi|YaBrowser|Whale|DuckDuckGo|Brave)\//i.test(ua)
    && !/;\s*wv\b/i.test(ua)
    && !isCurrentInAppBrowser();
}
