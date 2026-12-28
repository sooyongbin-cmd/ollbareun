"use client";

import { useEducationRefresh } from "@/lib/use-education-refresh";
import { notifyEducationChanged, educationTypeLabels, educationTypes, isEducationResourceForDate, type EducationType } from "@/lib/education-periods";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LoadingBoard from "@/components/loading-board";
import { readStoredGuardSession } from "../../guard-session-storage";
import { selectGuardWorkSchedule, type GuardWorkSchedule } from "@/lib/guard-work-schedule";
import { formatYoutubeDuration, getYoutubeVideoId } from "@/lib/youtube";
import type { YoutubePlayer } from "@/lib/youtube-iframe-types";
import { createInitialWatchProgress, hasEnoughEducationWatchTime, requiredPlaybackRate, sampleEducationWatchProgress } from "@/lib/education-watch-progress";
import styles from "./page.module.css";

type EducationResourceRow = {
  id: string;
  title: string;
  youtube_link: string;
  created_at: string;
  education_type: EducationType;
  startdate: string;
  enddate: string;
};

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

function readGuardEmployeeId() {
  const session = readStoredGuardSession<GuardSession>({ touch: true });
  return typeof session?.employee?.id === "string" && session.employee.id.trim() ? session.employee.id.trim() : null;
}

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

function readEducationWorkDate() {
  const session = readStoredGuardSession<GuardSession>({ touch: true });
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
  const [workDate] = useState(readEducationWorkDate);
  const [resources, setResources] = useState<EducationResourceRow[]>([]);
  const [completedResourceIds, setCompletedResourceIds] = useState<string[]>([]);
  const [selectedResource, setSelectedResource] = useState<EducationResourceRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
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
  const completedResourceIdsRef = useRef(new Set<string>());

  const markEducationCompletion = useCallback(async (resourceId: string) => {
    const employeeId = readGuardEmployeeId();
    if (!employeeId) {
      setCompletionError("경비원 정보를 찾을 수 없습니다.");
      return;
    }

    try {
      setCompletionError("");
      const response = await fetch("/api/education/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, resourceId, workDate }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? "교육이수 정보를 저장하지 못했습니다.");
      }

      notifyEducationChanged();
      completedResourceIdsRef.current.add(resourceId);
      setCompletedResourceIds((previousIds) =>
        previousIds.includes(resourceId) ? previousIds : [...previousIds, resourceId],
      );
      setSelectedResource((currentResource) => {
        if (currentResource?.id !== resourceId) {
          return currentResource;
        }

        return null;
      });
    } catch (completionError) {
      completedResourceIdsRef.current.delete(resourceId);
      setCompletionError(
        completionError instanceof Error ? completionError.message : "교육이수 정보를 저장하지 못했습니다.",
      );
    }
  }, [workDate]);

  useEffect(() => {
    let ignore = false;

    if (!workDate) return;

    async function loadResources() {
      try {
        const employeeId = readGuardEmployeeId();
        if (!employeeId) throw new Error("경비원 정보를 찾을 수 없습니다.");
        const response = await fetch(`/api/guard/education/list?${new URLSearchParams({ workDate }).toString()}`);
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "안전교육 목록을 불러오지 못했습니다.");
        }
        const completionRows = (payload.completions ?? []) as EducationCompletionRow[];
        if (completionRows.some((completion) => completion.employee_id !== employeeId)) {
          throw new Error("로그인한 근무자 정보를 다시 확인해 주세요.");
        }

        if (!ignore) {
          const nextResources = ((payload.resources ?? []) as EducationResourceRow[])
            .filter((resource) => isEducationResourceForDate(resource, workDate));
          const nextCompletedResourceIds = new Set(
            completionRows
              .filter((completion) => completion.employee_id === employeeId && completion.is_completed)
              .map((completion) => completion.resource_id),
          );

          completedResourceIdsRef.current = nextCompletedResourceIds;
          setResources(nextResources);
          setCompletedResourceIds([...nextCompletedResourceIds]);
          setListError("");
        }
      } catch (loadError) {
        if (!ignore) {
          setListError(loadError instanceof Error ? loadError.message : "안전교육 목록을 불러오지 못했습니다.");
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    void loadResources();

    return () => {
      ignore = true;
    };
  }, [refreshVersion, workDate]);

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
        || completedResourceIdsRef.current.has(resourceId)) return;
      completedResourceIdsRef.current.add(resourceId);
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
