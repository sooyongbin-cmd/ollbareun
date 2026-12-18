export const requiredPlaybackRate = 1;
const maximumAllowedForwardSeconds = 3;
const completionWatchRatio = 0.9;
// At 500 ms sampling, allow up to 1.5 s of tolerance at the loop boundary.
const maximumLoopBoundarySeconds = 1.5;

type WatchProgress = {
  lastAllowedTime: number;
  lastSampleTime: number;
  watchedSeconds: number;
};

export function createInitialWatchProgress(): WatchProgress {
  return { lastAllowedTime: 0, lastSampleTime: 0, watchedSeconds: 0 };
}

export function hasEnoughEducationWatchTime(progress: WatchProgress, duration: number) {
  return Number.isFinite(duration) && duration > 0 && progress.watchedSeconds >= duration * completionWatchRatio;
}

type WatchSampleResult = {
  loopCompleted: boolean;
  resetPlaybackRate?: boolean;
  seekTo?: number;
  percent?: number;
};

/** Tracks the furthest verified position without counting repeated segments twice. */
export function sampleEducationWatchProgress(
  progress: WatchProgress, currentTime: number, duration: number, playbackRate: number,
): WatchSampleResult {
  if (!Number.isFinite(currentTime) || currentTime < 0) return { loopCompleted: false };

  if (playbackRate !== requiredPlaybackRate) {
    progress.lastSampleTime = progress.lastAllowedTime;
    return { loopCompleted: false, resetPlaybackRate: true, seekTo: progress.lastAllowedTime };
  }

  const previousTime = progress.lastSampleTime;
  const elapsed = currentTime - previousTime;
  if (elapsed > maximumAllowedForwardSeconds) {
    progress.lastSampleTime = progress.lastAllowedTime;
    return { loopCompleted: false, seekTo: progress.lastAllowedTime };
  }

  // Shorts can restart without an ENDED event. Only accept a wrap from the
  // verified end region back to the start after enough normal-speed viewing.
  if (hasEnoughEducationWatchTime(progress, duration) && elapsed < 0) {
    const boundary = Math.min(maximumLoopBoundarySeconds, duration * (1 - completionWatchRatio));
    if (previousTime >= duration - boundary && currentTime <= boundary) {
      progress.lastSampleTime = currentTime;
      progress.lastAllowedTime = currentTime;
      return { loopCompleted: true, percent: 100 };
    }
  }

  if (elapsed > 0) {
    progress.watchedSeconds = Math.max(progress.watchedSeconds, currentTime);
  }
  progress.lastSampleTime = currentTime;
  progress.lastAllowedTime = currentTime;

  const percent = Number.isFinite(duration) && duration > 0
    ? Math.min(100, Math.floor((progress.watchedSeconds * 100) / duration))
    : undefined;
  return { loopCompleted: false, percent };
}
