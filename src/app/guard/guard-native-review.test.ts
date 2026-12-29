import { beforeEach, describe, expect, it, vi } from "vitest";
import { guardReviewIntent, rememberGuardReviewCapability, requestGuardReviewAfterClockIn } from "./guard-native-review";

describe("guard Android review", () => {
  const now = 1_800_000_000_000;
  const packageName = "guard.ollbareun.vercel.app";
  const referrer = "android-app://" + packageName;
  const url = "https://www.olbareum.com/guard?nativeReview=1";
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("requires a supported native launch with the review capability", () => {
    rememberGuardReviewCapability(url, "", sessionStorage);
    expect(requestGuardReviewAfterClockIn("출근", true, vi.fn(), now)).toBe(false);
    rememberGuardReviewCapability(url.replace("?nativeReview=1", ""), referrer, sessionStorage);
    expect(requestGuardReviewAfterClockIn("출근", true, vi.fn(), now)).toBe(false);
    rememberGuardReviewCapability(url, referrer, sessionStorage);
    const launch = vi.fn();
    expect(requestGuardReviewAfterClockIn("출근", true, launch, now)).toBe(true);
    expect(launch).toHaveBeenCalledWith(guardReviewIntent(packageName));
  });

  it("never requests when clock-in failed or when clocking out", () => {
    rememberGuardReviewCapability(url, referrer, sessionStorage);
    const launch = vi.fn();
    expect(requestGuardReviewAfterClockIn("출근", false, launch, now)).toBe(false);
    expect(requestGuardReviewAfterClockIn("퇴근", true, launch, now)).toBe(false);
    expect(launch).not.toHaveBeenCalled();
  });

  it("allows a second request only after seven full days", () => {
    rememberGuardReviewCapability(url, referrer, sessionStorage);
    const launch = vi.fn();
    const week = 7 * 24 * 60 * 60 * 1000;
    expect(requestGuardReviewAfterClockIn("출근", true, launch, now)).toBe(true);
    expect(requestGuardReviewAfterClockIn("출근", true, launch, now + week - 1)).toBe(false);
    expect(requestGuardReviewAfterClockIn("출근", true, launch, now + week)).toBe(true);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("leaves attendance usable if launch or storage fails", () => {
    rememberGuardReviewCapability(url, referrer, sessionStorage);
    expect(requestGuardReviewAfterClockIn("출근", true, () => { throw new Error("unavailable"); }, now)).toBe(false);
    expect(requestGuardReviewAfterClockIn("출근", true, vi.fn(), now + 1)).toBe(false);
  });
});
