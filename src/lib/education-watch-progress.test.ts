import { describe, expect, it } from "vitest";
import { createInitialWatchProgress, hasEnoughEducationWatchTime, sampleEducationWatchProgress } from "./education-watch-progress";

describe("education video watch progress", () => {
  const duration = 15;

  it("detects a complete Shorts loop without requiring ENDED", () => {
    const progress = createInitialWatchProgress();
    for (let time = 0.5; time <= 14.5; time += 0.5) {
      expect(sampleEducationWatchProgress(progress, time, duration, 1).loopCompleted).toBe(false);
    }
    expect(sampleEducationWatchProgress(progress, 0.2, duration, 1)).toMatchObject({ loopCompleted: true, percent: 100 });
  });

  it("does not count repeated early segments as additional watch time", () => {
    const progress = createInitialWatchProgress();
    for (let replay = 0; replay < 4; replay += 1) {
      for (let time = 0; time <= 5; time += 0.5) {
        expect(sampleEducationWatchProgress(progress, time, duration, 1).loopCompleted).toBe(false);
      }
    }
    expect(progress.watchedSeconds).toBe(5);
    expect(hasEnoughEducationWatchTime(progress, duration)).toBe(false);
  });

  it("rejects a forward jump to the end followed by a rewind", () => {
    const progress = createInitialWatchProgress();
    sampleEducationWatchProgress(progress, 1, duration, 1);
    expect(sampleEducationWatchProgress(progress, 14.5, duration, 1)).toMatchObject({ seekTo: 1, loopCompleted: false });
    expect(sampleEducationWatchProgress(progress, 0, duration, 1).loopCompleted).toBe(false);
    expect(hasEnoughEducationWatchTime(progress, duration)).toBe(false);
  });

  it("does not count fast playback and restores the last verified position", () => {
    const progress = createInitialWatchProgress();
    sampleEducationWatchProgress(progress, 1, duration, 1);
    expect(sampleEducationWatchProgress(progress, 14.5, duration, 2)).toMatchObject({
      resetPlaybackRate: true, seekTo: 1, loopCompleted: false,
    });
    expect(progress.watchedSeconds).toBe(1);
  });

  it("retains the existing 90 percent threshold for a normal ENDED event", () => {
    const progress = createInitialWatchProgress();
    for (let time = 1; time <= 95; time += 1) sampleEducationWatchProgress(progress, time, 100, 1);
    expect(hasEnoughEducationWatchTime(progress, 100)).toBe(true);
    expect(hasEnoughEducationWatchTime(progress, 0)).toBe(false);
  });
});
