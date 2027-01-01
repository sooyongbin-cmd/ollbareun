"use client";

import { getWorkerIOSPlugin } from "@/lib/worker-ios";
import { useEducationRefresh } from "@/lib/use-education-refresh";
import { notifyEducationChanged, educationTypeLabels, educationTypes, isEducationResourceForDate, type EducationType } from "@/lib/education-periods";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import LoadingBoard from "@/components/loading-board";
import { readStoredGuardSession, subscribeToGuardSessionChange } from "../../guard-session-storage";
import { clearGuardEducationCache, guardEducationCacheKey, readGuardEducationCache, writeGuardEducationCache, type EducationDisplaySnapshot, type EducationResourceRow } from "../../guard-education-cache";
import { selectGuardWorkSchedule, type GuardWorkSchedule } from "@/lib/guard-work-schedule";
import { formatYoutubeDuration, getYoutubeVideoId } from "@/lib/youtube";
import type { YoutubePlayer } from "@/lib/youtube-iframe-types";
import { createInitialWatchProgress, hasEnoughEducationWatchTime, requiredPlaybackRate, sampleEducationWatchProgress } from "@/lib/education-watch-progress";
import styles from "./page.module.css";

type EducationCompletionRow = {
  employee_id: string;
  resource_id: string;
  is_completed: boolean;
  education_type: EducationType;
};

type GuardSession = {
  employee?: {
    id?: unknown;
  };
  attendance?: {
    work_date?: unknown;
    work_intime?: string | null;
    work_outtime?: string | null;
  } | null;
  scheduledAttendances?: GuardWorkSchedule[] | null;
};

type DurationRefreshStatus = "idle" | "loading" | "ready" | "unavailable";

const youtubeApiScriptId = "youtube-iframe-api";
const youtubePlayerEndedState = 0;
const watchProgressIntervalMs = 500;

function isWorkDate(value: unknown): value is string {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function currentKstDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function readEducationWorkDate(session: GuardSession | null) {
  const selectedSchedule = selectGuardWorkSchedule(session?.scheduledAttendances ?? []);
  if (selectedSchedule?.work_intime && !selectedSchedule.work_outtime && isWorkDate(selectedSchedule.work_date)) return selectedSchedule.work_date;
  if (!selectedSchedule && session?.attendance?.work_intime && !session.attendance.work_outtime && isWorkDate(session.attendance.work_date)) return session.attendance.work_date;
  if (typeof window !== "undefined") {
    const queryWorkDate = new URLSearchParams(window.location.search).get("workDate");
    if (isWorkDate(queryWorkDate)) return queryWorkDate;
  }

  const scheduledWorkDate = selectGuardWorkSchedule(session?.scheduledAttendances ?? [])?.work_date;
  if (isWorkDate(scheduledWorkDate)) return scheduledWorkDate;
  if (isWorkDate(session?.attendance?.work_date)) return session.attendance.work_date;
  return currentKstDate();
}

function readEducationScopeKey() {
  const session = readStoredGuardSession<GuardSession>();
  return guardEducationCacheKey(session, readEducationWorkDate(session));
}

function subscribeEducationScope(onChange: () => void) {
  const unsubscribe = subscribeToGuardSessionChange(onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    unsubscribe();
    window.removeEventListener("popstate", onChange);
  };
}

function isAuthFailure(status: number) {
  return status === 401 || status === 403 || status === 404;
}

function getYoutubeEmbedUrl(youtubeLink: string, origin?: string) {
  const createEmbedUrl = (videoId: string) => {
    const params = new URLSearchParams({
      enablejsapi: "1",
      playsinline: "1",
      rel: "0",
      controls: "0",
      fs: "1",
      disablekb: "1",
      modestbranding: "1",
    });

    if (origin) {
      params.set("origin", origin);
    }

    return `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
  };

  try {
    const url = new URL(youtubeLink);
    const hostname = url.hostname.toLowerCase();

    if (hostname === "youtu.be") {
      const videoId = url.pathname.split("/").filter(Boolean)[0];
      return videoId ? createEmbedUrl(videoId) : "";
    }

    if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(hostname)) {
      if (url.pathname === "/watch") {
        const videoId = url.searchParams.get("v");
        return videoId ? createEmbedUrl(videoId) : "";
      }

      const [section, videoId] = url.pathname.split("/").filter(Boolean);
      if (section === "embed" && videoId) {
        return createEmbedUrl(videoId);
      }
      if (section === "shorts" && videoId) {
        return createEmbedUrl(videoId);
      }
    }
  } catch {
    return "";
  }

  return "";
}

export default function GuardSafetyEducationPage() {
  const refreshVersion = useEducationRefresh();
  const scope = useSyncExternalStore(subscribeEducationScope, readEducationScopeKey, () => null);
  // Remount the display and player on employee, login identity or work-date
  // changes; old responses cannot paint a new session's education list.
  const [employeeId, , workDate] = scope ? JSON.parse(scope) as [string, string, string] : ["", "", currentKstDate()];
  return <GuardSafetyEducationContent key={scope ?? "no-session"} scope={scope} employeeId={employeeId} workDate={workDate} refreshVersion={refreshVersion} />;
}

function GuardSafetyEducationContent({ scope, employeeId, workDate, refreshVersion }: {
  scope: string | null;
  employeeId: string;
  workDate: string;
  refreshVersion: number;
}) {
  const [snapshot, setSnapshot] = useState<EducationDisplaySnapshot | null>(() => scope ? readGuardEducationCache(scope, workDate) : null);
  const snapshotRef = useRef(snapshot);
  const resources = useMemo(() => snapshot?.resources ?? [], [snapshot]);
  const completedResourceIds = useMemo(() => snapshot?.completedResourceIds ?? [], [snapshot]);
  const [selectedResource, setSelectedResource] = useState<EducationResourceRow | null>(null);
  const [loading, setLoading] = useState(!snapshot);
  const [listError, setListError] = useState("");
  const [listWarning, setListWarning] = useState("");
  const [completionError, setCompletionError] = useState("");
  const [watchPercent, setWatchPercent] = useState(0);
  const [selectedDurationSeconds, setSelectedDurationSeconds] = useState<number | null>(null);
  const [selectedDurationStatus, setSelectedDurationStatus] = useState<DurationRefreshStatus>("idle");
  const [playerReady, setPlayerReady] = useState(() => typeof window !== "undefined" && Boolean(window.YT?.Player));
  const [loadedIframeResourceId, setLoadedIframeResourceId] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<YoutubePlayer | null>(null);
  const watchProgressIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchProgressRef = useRef(createInitialWatchProgress());
  const completedResourceIdsRef = useRef(new Set(completedResourceIds));
  const pendingCompletionIds = useRef(new Set<string>());
  const completionRevision = useRef(0);
  const authRevision = useRef(0);
  const authBlocked = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const stillCurrent = useCallback(() => mounted.current && scope !== null && readEducationScopeKey() === scope, [scope]);

  const applySnapshot = useCallback((next: EducationDisplaySnapshot) => {
    if (!scope || !stillCurrent()) return;
    snapshotRef.current = next;
    completedResourceIdsRef.current = new Set(next.completedResourceIds);
    setSnapshot(next);
    writeGuardEducationCache(scope, next);
  }, [scope, stillCurrent]);

  const invalidate = useCallback((message: string) => {
    if (!scope || !stillCurrent()) return;
    clearGuardEducationCache(scope);
    authRevision.current += 1;
    authBlocked.current = true;
    snapshotRef.current = null;
    completedResourceIdsRef.current.clear();
    setSnapshot(null);
    setSelectedResource(null);
    setListWarning("");
    setListError(message);
    setLoading(false);
  }, [scope, stillCurrent]);

  const markEducationCompletion = useCallback(async (resourceId: string) => {
    const authorization = authRevision.current;
    try {
      if (!employeeId || !stillCurrent() || authBlocked.current) return;
      setCompletionError("");
      const response = await fetch("/api/education/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, resourceId, workDate }),
      });
      if (!stillCurrent() || authorization !== authRevision.current) return;
      if (isAuthFailure(response.status)) {
        invalidate("로그인이 만료되었거나 안전교육 이용 권한이 없습니다. 다시 로그인해 주세요.");
        return;
      }
      const payload = await response.json();
      if (!stillCurrent() || authorization !== authRevision.current) return;
      if (!response.ok) {
        throw new Error(payload.error ?? "교육이수 정보를 저장하지 못했습니다.");
      }
      const completion = payload.completion;
      if (completion?.employee_id !== employeeId || completion?.resource_id !== resourceId || completion?.is_completed !== true) {
        throw new Error("교육이수 저장 결과를 확인할 수 없습니다.");
      }

      // Only confirmed success can update the cache. A GET which began before
      // this success is discarded; a fresh GET may still reflect a later
      // server-side removal, changed resource validity or authorization.
      completionRevision.current += 1;
      const current = snapshotRef.current;
      if (current?.resources.some((resource) => resource.id === resourceId && isEducationResourceForDate(resource, workDate))) {
        applySnapshot({ ...current, completedResourceIds: [...new Set([...current.completedResourceIds, resourceId])] });
      }
      setSelectedResource((currentResource) => currentResource?.id === resourceId ? null : currentResource);
      notifyEducationChanged();
    } catch (completionError) {
      if (stillCurrent() && authorization === authRevision.current) {
        setCompletionError(completionError instanceof Error ? completionError.message : "교육이수 정보를 저장하지 못했습니다.");
      }
    } finally {
      pendingCompletionIds.current.delete(resourceId);
    }
  }, [employeeId, workDate, stillCurrent, applySnapshot, invalidate]);

  useEffect(() => {
    let ignore = false;
    const revisionAtStart = completionRevision.current;
    const authorizationAtStart = authRevision.current;
    if (!scope) {
      if (readEducationScopeKey() === null) clearGuardEducationCache();
      setListError("경비원 정보를 찾을 수 없습니다.");
      setLoading(false);
      return;
    }

    async function loadResources() {
      const active = () => !ignore && stillCurrent() && authorizationAtStart === authRevision.current;
      try {
        const response = await fetch(`/api/guard/education/list?${new URLSearchParams({ workDate }).toString()}`);
        if (!active()) return;
        // Auth results remain authoritative even when an overlapping POST succeeded.
        if (isAuthFailure(response.status)) {
          invalidate("로그인이 만료되었거나 안전교육 이용 권한이 없습니다. 다시 로그인해 주세요.");
          return;
        }
        const payload = await response.json();
        if (!active()) return;
        if (!response.ok) {
          throw new Error(payload.error ?? "안전교육 목록을 불러오지 못했습니다.");
        }
        const completionRows = (payload.completions ?? []) as EducationCompletionRow[];
        if (completionRows.some((completion) => completion.employee_id !== employeeId)) {
          invalidate("로그인한 근무자 정보를 다시 확인해 주세요.");
          return;
        }
        if (revisionAtStart !== completionRevision.current) return;

        const nextResources = ((payload.resources ?? []) as EducationResourceRow[])
          .filter((resource) => isEducationResourceForDate(resource, workDate));
        const validResourceIds = new Set(nextResources.map((resource) => resource.id));
        const nextCompletedResourceIds = [...new Set(completionRows
          .filter((completion) => completion.is_completed && validResourceIds.has(completion.resource_id))
          .map((completion) => completion.resource_id))];
        authBlocked.current = false;
        applySnapshot({ resources: nextResources, completedResourceIds: nextCompletedResourceIds });
        // A successful visible iOS safety screen counts as checking the education
        // notifications. This background request does not delay the list render.
        if (getWorkerIOSPlugin() && document.visibilityState === "visible") {
          void fetch("/api/guard/education/notifications/read", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ employeeId }),
          }).catch(() => undefined);
        }
        // If an administrator removed or changed a cached resource while the
        // dialog was open, do not keep showing its stale video.
        setSelectedResource((current) => {
          if (!current) return current;
          const updated = nextResources.find((resource) => resource.id === current.id);
          return updated && updated.title === current.title && updated.youtube_link === current.youtube_link
            && updated.education_type === current.education_type ? current : null;
        });
        setListError("");
        setListWarning("");
      } catch (loadError) {
        if (active() && revisionAtStart === completionRevision.current) {
          if (snapshotRef.current) {
            setListWarning("최신 교육 목록을 불러오지 못했습니다. 이전 조회 결과를 표시합니다.");
          } else {
            setListError(loadError instanceof Error ? loadError.message : "안전교육 목록을 불러오지 못했습니다.");
          }
        }
      } finally {
        if (!ignore && stillCurrent()) setLoading(false);
      }
    }

    void loadResources();
    return () => { ignore = true; };
  }, [refreshVersion, scope, workDate, employeeId, stillCurrent, applySnapshot, invalidate]);

  const hasSelectedResource = selectedResource !== null;
  useEffect(() => {
    if (!hasSelectedResource) return;
    if (window.YT?.Player) {
      setPlayerReady(true);
      return;
    }

    let script = document.getElementById(youtubeApiScriptId) as HTMLScriptElement | null;
    const previousReady = window.onYouTubeIframeAPIReady;
    const ready = () => {
      previousReady?.();
      setPlayerReady(true);
    };
    const onError = () => setCompletionError("유튜브 플레이어를 불러오지 못했습니다.");
    window.onYouTubeIframeAPIReady = ready;

    if (!script) {
      script = document.createElement("script");
      script.id = youtubeApiScriptId;
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      // Remove a failed script even if the dialog was closed while loading.
      script.addEventListener("error", () => script?.remove(), { once: true });
      script.addEventListener("error", onError);
      document.body.appendChild(script);
    } else {
      script.addEventListener("error", onError);
    }

    return () => {
      script?.removeEventListener("error", onError);
      if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previousReady;
    };
  }, [hasSelectedResource]);

  const sortedResources = useMemo(
    () =>
      [...resources].sort((left, right) => {
        return educationTypes.indexOf(left.education_type) - educationTypes.indexOf(right.education_type)
          || left.title.localeCompare(right.title, "ko-KR");
      }),
    [resources],
  );
  const completedResourceIdSet = useMemo(() => new Set(completedResourceIds), [completedResourceIds]);
  const completedResourceCount = resources.filter((resource) => completedResourceIdSet.has(resource.id)).length;
  const completionPercentage = resources.length ? Math.round((completedResourceCount / resources.length) * 100) : 0;
  const selectedEmbedUrl = selectedResource
    ? getYoutubeEmbedUrl(selectedResource.youtube_link, typeof window !== "undefined" ? window.location.origin : "")
    : "";

  useEffect(() => {
    const clearWatchProgressInterval = () => {
      if (watchProgressIntervalRef.current) {
        clearInterval(watchProgressIntervalRef.current);
        watchProgressIntervalRef.current = null;
      }
    };

    const resetWatchProgress = () => {
      watchProgressRef.current = createInitialWatchProgress();
    };

    if (
      !selectedResource ||
      !playerReady ||
      loadedIframeResourceId !== selectedResource.id ||
      !iframeRef.current ||
      !window.YT?.Player
    ) {
      clearWatchProgressInterval();
      resetWatchProgress();
      playerRef.current?.destroy();
      playerRef.current = null;
      return;
    }

    clearWatchProgressInterval();
    resetWatchProgress();
    playerRef.current?.destroy();

    let durationTimer: ReturnType<typeof setTimeout> | null = null;
    const refreshDuration = (player: YoutubePlayer, attempt = 0) => {
      try {
        const duration = player.getDuration();
        if (duration > 0 && Number.isFinite(duration)) {
          setSelectedDurationSeconds(Math.floor(duration));
          setSelectedDurationStatus("ready");
          return;
        }
      } catch {
        setSelectedDurationStatus("unavailable");
        return;
      }

      if (attempt < 20) {
        durationTimer = setTimeout(() => refreshDuration(player, attempt + 1), 250);
        return;
      }

      setSelectedDurationStatus("unavailable");
    };

    const completeEducation = (player: YoutubePlayer) => {
      const resourceId = selectedResource.id;
      if (player.getPlaybackRate() !== requiredPlaybackRate
        || !hasEnoughEducationWatchTime(watchProgressRef.current, player.getDuration())
        || completedResourceIdsRef.current.has(resourceId) || pendingCompletionIds.current.has(resourceId)) return;
      pendingCompletionIds.current.add(resourceId);
      setWatchPercent(100);
      void markEducationCompletion(resourceId);
    };

    playerRef.current = new window.YT.Player(iframeRef.current, {
      videoId: getYoutubeVideoId(selectedResource.youtube_link),
      playerVars: {
        enablejsapi: 1,
        playsinline: 1,
        rel: 0,
        controls: 0,
        fs: 1,
        disablekb: 1,
        modestbranding: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: (event) => {
          event.target.setPlaybackRate(requiredPlaybackRate);
          refreshDuration(event.target);
        },
        onPlaybackRateChange: (event) => {
          if (event.data !== requiredPlaybackRate) {
            event.target.setPlaybackRate(requiredPlaybackRate);
            event.target.seekTo(watchProgressRef.current.lastAllowedTime, true);
          }
        },
        onStateChange: (event) => {
          if (event.data === youtubePlayerEndedState && playerRef.current) {
            completeEducation(playerRef.current);
          }
        },
      },
    });

    watchProgressIntervalRef.current = setInterval(() => {
      const player = playerRef.current;
      if (!player) return;

      const sample = sampleEducationWatchProgress(
        watchProgressRef.current, player.getCurrentTime(), player.getDuration(), player.getPlaybackRate(),
      );
      if (sample.resetPlaybackRate) player.setPlaybackRate(requiredPlaybackRate);
      if (sample.seekTo !== undefined) player.seekTo(sample.seekTo, true);
      if (sample.percent !== undefined) setWatchPercent(sample.percent);
      if (sample.loopCompleted) completeEducation(player);
    }, watchProgressIntervalMs);

    return () => {
      clearWatchProgressInterval();
      resetWatchProgress();
      if (durationTimer !== null) {
        clearTimeout(durationTimer);
      }
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [loadedIframeResourceId, markEducationCompletion, playerReady, selectedResource]);

  return (
    <main className={styles.safetyPage}>
      <section aria-label="안전교육 목록" className={styles.safetyCard}>
        <div className={styles.headingRow}>
          <h1 className={styles.heading}>안전교육</h1>
          <p className={styles.progress}>
            {completedResourceCount}/{resources.length} 완료 ({completionPercentage}%)
          </p>
        </div>

        <div className={styles.description}>
          <p className={styles.descriptionText}>
            필수 안전교육 영상을 시청하고 이수를 완료해 주세요. 리스트의 각 제목을 터치하면 시청하실 수 있습니다.
            {workDate !== currentKstDate() ? ` (출근일 ${workDate} 기준)` : ""}
          </p>
        </div>

        {listWarning && <p className={styles.error} role="status">{listWarning}</p>}
        {loading ? (
          <div className={styles.educationList}>
            <LoadingBoard className={styles.loading} label="안전교육 목록을 불러오는 중입니다." />
          </div>
        ) : listError ? (
          <p className={styles.error} role="alert">{listError}</p>
        ) : sortedResources.length === 0 ? (
          <div className={styles.emptyState}>
            <p>등록된 안전교육 자료가 없습니다.</p>
          </div>
        ) : (
          <div aria-label="안전교육 자료" className={styles.educationList}>
            {sortedResources.map((resource) => {
              const completed = completedResourceIdSet.has(resource.id);
              const titleId = `education-title-${resource.id}`;
              const statusId = `education-status-${resource.id}`;

              return (
                <button
                  aria-describedby={statusId}
                  aria-labelledby={titleId}
                  className={styles.educationItem}
                  data-completed={completed}
                  key={resource.id}
                  onClick={() => {
                    setLoadedIframeResourceId(null);
                    setWatchPercent(0);
                    setSelectedResource(resource);
                    setSelectedDurationStatus("loading");
                    setCompletionError("");
                  }}
                  type="button"
                >
                  <span className={styles.educationTitle} id={titleId}>
                    {resource.title} ({resource.education_type === "monthly" ? "월별" : resource.education_type === "other" ? "연간" : educationTypeLabels[resource.education_type]})
                  </span>
                  <span className={`${styles.educationStatus} ${completed ? styles.completedStatus : styles.incompleteStatus}`} id={statusId}>
                    {completed ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img alt="" className={styles.checkIcon} height="16" src="/guard-assets/check-square-complete.svg" width="16" />
                        이수 완료
                      </>
                    ) : "미이수"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {completionError && !selectedResource ? <p role="alert" className={styles.error}>{completionError}</p> : null}
        <Dialog
          open={selectedResource !== null}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedResource(null);
              setLoadedIframeResourceId(null);
              setSelectedDurationSeconds(null);
              setSelectedDurationStatus("idle");
              setCompletionError("");
            }
          }}
        >
          <DialogContent data-guard-education-dialog className={`${styles.educationDialog} gap-1 w-screen max-w-[100vw] max-h-[90dvh] overflow-x-hidden overflow-y-auto p-0 sm:w-[calc(100%-2rem)] sm:max-w-4xl sm:p-6`}>
            <DialogHeader className={`${styles.educationDialogHeader} px-4 pt-4 sm:px-0 sm:pt-0`}>
              <DialogTitle className="pr-6">{selectedResource?.title ?? "안전교육 영상"}</DialogTitle>
              <DialogDescription>
                영상을 끝까지 시청하면 교육이수가 처리됩니다.
                {selectedResource && selectedEmbedUrl ? (
                  <> (동영상 길이: {selectedDurationSeconds === null && selectedDurationStatus === "loading"
                    ? "확인 중..."
                    : formatYoutubeDuration(selectedDurationSeconds)} · 이수율: {watchPercent}%)</>
                ) : null}
              </DialogDescription>
            </DialogHeader>
            <section aria-label="안전교육 영상" className={`${styles.educationVideoSection} w-full space-y-4`}>
              {selectedResource && selectedEmbedUrl ? (
                <>
                  <iframe
                    key={selectedResource.id}
                    ref={iframeRef}
                    className={`${styles.educationVideoFrame} aspect-video w-full rounded-[0.75rem] border border-border bg-black`}
                    src={selectedEmbedUrl}
                    title={selectedResource.title}
                    onLoad={() => setLoadedIframeResourceId(selectedResource.id)}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                </>
              ) : (
                <p className="p-8 text-center text-muted-foreground">재생할 수 없는 안전교육 링크입니다.</p>
              )}
              {completionError ? <p role="alert" className="text-[1rem] text-destructive">{completionError}</p> : null}
            </section>
          </DialogContent>
        </Dialog>
    </main>
  );
}
