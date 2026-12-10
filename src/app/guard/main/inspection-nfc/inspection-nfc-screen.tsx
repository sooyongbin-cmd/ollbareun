"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  buildInspectionQrPayload,
  parseInspectionQrPayload,
  type InspectionQrPayload,
  type InspectionSiteRow,
  type InspectionLogRow,
} from "@/lib/inspection";
import Link from "next/link";
import AlertModal from "@/components/modals/alert-modal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isCurrentInAppBrowser, isStandaloneApp } from "@/lib/in-app-browser";
import { readStoredGuardSession, readStoredGuardSessionSnapshot, subscribeToGuardSessionChange } from "../../guard-session-storage";
import { getWorkerIOSPlugin } from "@/lib/worker-ios";
import styles from "./page.module.css";

type GuardSession = {
  employee?: { id?: string; name?: string; role?: string };
  worksite?: { id?: string; name?: string };
};

type NfcWindow = Window & { NDEFReader?: new () => NDEFReaderLike };
type NDEFReaderLike = {
  scan: () => Promise<void>;
  onreading: ((event: unknown) => void) | null;
  onreadingerror: (() => void) | null;
};
type NdefRecordLike = {
  recordType?: string;
  data?: unknown;
  encoding?: string;
};
type InspectionSource = { type: "payload"; value: unknown } | { type: "site-id"; value: string };

interface GuardInspectionNfcScreenProps {
  presentation?: "legacy" | "work";
}

const TODAY_INSPECTION_LOGS_LIMIT = 100;
const nfcScanPrompt = "NFC 태그를 가까이 대세요.";

function decodeRecordText(record: NdefRecordLike) {
  const data = record.data;
  if (typeof data === "string") {
    return data;
  }

  if (data instanceof ArrayBuffer) {
    return new TextDecoder(record.encoding || "utf-8").decode(data);
  }

  if (ArrayBuffer.isView(data)) {
    return new TextDecoder(record.encoding || "utf-8").decode(data);
  }

  return "";
}

function toInspectionPayloadFromSite(site: InspectionSiteRow): InspectionQrPayload {
  return buildInspectionQrPayload(site);
}

function parseInspectionSourceText(value: string): InspectionSource | null {
  try {
    return { type: "payload", value: JSON.parse(value) as unknown };
  } catch {
    const match = value.match(/[?&]payload=([^&]+)/);
    if (match) {
      try {
        return { type: "payload", value: JSON.parse(decodeURIComponent(match[1])) as unknown };
      } catch {
        return null;
      }
    }
    const siteId = value.match(/[?&]s=([^&]+)/)?.[1];
    return siteId ? { type: "site-id", value: decodeURIComponent(siteId) } : null;
  }
}

function extractSourceFromReading(event: unknown): InspectionSource | null {
  if (!event || typeof event !== "object" || !("message" in event)) {
    return null;
  }

  const message = (event as { message?: { records?: NdefRecordLike[] } }).message;
  const records = message?.records ?? [];
  for (const record of records) {
    if (record.recordType === "url") {
      const urlText = decodeRecordText(record);
      const source = parseInspectionSourceText(urlText);
      if (source) {
        return source;
      }
    }
    if (record.recordType === "text") {
      const source = parseInspectionSourceText(decodeRecordText(record));
      if (source) {
        return source;
      }
    }
  }

  return null;
}

function getInitialSourceFromUrl(): InspectionSource | null {
  const url = new URL(window.location.href);
  const payload = url.searchParams.get("payload");
  if (payload) {
    try {
      return { type: "payload", value: JSON.parse(payload) as unknown };
    } catch {
      return { type: "payload", value: payload };
    }
  }

  const siteId = url.searchParams.get("s");
  return siteId ? { type: "site-id", value: siteId } : null;
}

function clearInitialSourceFromUrl() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("payload") && !url.searchParams.has("s")) {
    return;
  }

  url.searchParams.delete("payload");
  url.searchParams.delete("s");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function formatCompletionTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "완료시간 미등록";
  }

  return `완료시간 ${new Intl.DateTimeFormat("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(date)}`;
}

async function postInspectionLog(input: {
  employeeId: string;
  employeeName: string;
  qrPayload: InspectionQrPayload;
}) {
  const response = await fetch("/api/inspection/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      employeeId: input.employeeId,
      employeeName: input.employeeName,
      inspectionSiteId: input.qrPayload.siteId,
      qrPayload: input.qrPayload,
    }),
  });
  const payload = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "현장점검을 저장하지 못했습니다.");
  }
}

async function fetchInspectionSitePayload(siteId: string) {
  const response = await fetch(`/api/inspection/sites/${encodeURIComponent(siteId)}`);
  const payload = (await response.json()) as { site?: InspectionSiteRow; error?: string };
  if (!response.ok || !payload.site) {
    throw new Error(payload.error ?? "점검 위치 정보를 불러오지 못했습니다.");
  }
  return toInspectionPayloadFromSite(payload.site);
}

export function GuardInspectionNfcScreen({ presentation = "legacy" }: GuardInspectionNfcScreenProps) {
  const storedSession = useSyncExternalStore(subscribeToGuardSessionChange, readStoredGuardSessionSnapshot, () => null);
  let session: GuardSession | null = null;
  try { session = storedSession ? JSON.parse(storedSession) as GuardSession : null; } catch { /* Invalid session. */ }
  const employeeId = session?.employee?.id;
  const worksiteId = session?.worksite?.id;
  const worksiteName = session?.worksite?.name ?? "근무지 미등록";
  const title = presentation === "work"
    ? session?.employee?.role === "미화원" ? "청소구역(NFC 태깅)" : "순찰(NFC 태깅)"
    : session?.employee?.role === "미화원" ? "청소구역(NFC태그)" : "순찰(NFC태그)";
  const [siteList, setSiteList] = useState<{
    key: string;
    sites: InspectionSiteRow[];
    completed: string[];
    completionTimes: Record<string, string>;
    error: string;
  } | null>(null);
  const [savedSites, setSavedSites] = useState<string[]>([]);
  const [savedSiteTimes, setSavedSiteTimes] = useState<Record<string, string>>({});
  const listKey = `${employeeId}:${worksiteId}`;
  const currentList = siteList?.key === listKey ? siteList : null;

  useEffect(() => {
    if (!employeeId || !worksiteId) return;
    const controller = new AbortController();
    async function loadSites() {
      try {
        const [siteResponse, logResponse] = await Promise.all([
          fetch("/api/inspection/sites", { cache: "no-store", signal: controller.signal }),
          fetch(`/api/inspection/logs?worksiteId=${encodeURIComponent(worksiteId!)}`, { cache: "no-store", signal: controller.signal }),
        ]);
        if (!siteResponse.ok || !logResponse.ok) throw new Error("현장 점검 목록을 불러오지 못했습니다.");
        const siteData = await siteResponse.json() as { sites: InspectionSiteRow[] };
        const logData = await logResponse.json() as { logs: InspectionLogRow[] };
        const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const todayLogs = logData.logs.filter((log) => {
          const time = new Date(log.inspected_at).getTime();
          return log.employee_id === employeeId && log.worksite_id === worksiteId && Number.isFinite(time) &&
            new Date(time + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) === today;
        });
        const completed = todayLogs.flatMap((log) => log.inspection_site_id ? [log.inspection_site_id] : []);
        const completionTimes = todayLogs.reduce<Record<string, string>>((times, log) => {
          if (log.inspection_site_id) {
            times[log.inspection_site_id] = formatCompletionTime(log.inspected_at);
          }
          return times;
        }, {});
        if (!controller.signal.aborted) {
          setSiteList({
            key: listKey,
            sites: siteData.sites.filter((site) => site.worksite_id === worksiteId),
            completed,
            completionTimes,
            error: "",
          });
        }
      } catch {
        if (!controller.signal.aborted) {
          setSiteList({
            key: listKey,
            sites: [],
            completed: [],
            completionTimes: {},
            error: "현장 점검 목록을 불러오지 못했습니다.",
          });
        }
      }
    }
    void loadSites();
    return () => controller.abort();
  }, [employeeId, worksiteId, listKey]);
  const [nfcPayload, setNfcPayload] = useState<InspectionQrPayload | null>(null);
  const [status, setStatus] = useState(nfcScanPrompt);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [workScanOpen, setWorkScanOpen] = useState(false);
  const [alertMessage, setAlertMessage] = useState("");
  const [showAppRequired, setShowAppRequired] = useState(false);
  const [nativeScanning, setNativeScanning] = useState(false);
  const [nativeScanAttempt, setNativeScanAttempt] = useState(0);
  const [isAppContext, setIsAppContext] = useState<boolean | null>(null);
  const nativeNfc = isAppContext ? getWorkerIOSPlugin() : undefined;
  const canScanNative = Boolean(nativeNfc && employeeId && worksiteId);
  const [resumeScanAfterUrl, setResumeScanAfterUrl] = useState(false);
  const pendingUrlScanRef = useRef(false);
  const handledPayloadRef = useRef("");
  const workScanOpenRef = useRef(false);

  useEffect(() => {
    setIsAppContext(Boolean(getWorkerIOSPlugin()) || isStandaloneApp() || document.referrer.startsWith("android-app://"));
  }, []);

  const saveInspectionPayload = useCallback(
    async (rawPayload: unknown) => {
      const activeSession = readStoredGuardSession<GuardSession>({ touch: true });
      const employeeId = activeSession?.employee?.id;
      const employeeName = activeSession?.employee?.name;

      if (!employeeId || !employeeName) {
        setError("점검자 정보가 없습니다.");
        return;
      }

      const payloadKey = typeof rawPayload === "string" ? rawPayload : JSON.stringify(rawPayload);
      if (handledPayloadRef.current === payloadKey) {
        return;
      }

      handledPayloadRef.current = payloadKey;
      setError("");
      setStatus("NFC 태그 자료를 읽었습니다.");

      try {
        const parsed = parseInspectionQrPayload(rawPayload);
        setNfcPayload(parsed);
        setStatus("NFC 태그 자료를 읽었습니다. 점검 기록을 저장하는 중입니다.");
        await postInspectionLog({
          employeeId,
          employeeName,
          qrPayload: parsed,
        });
        const savedSiteKey = `${employeeId}:${parsed.worksiteId}:${parsed.siteId}`;
        setSavedSites((sites) => sites.includes(savedSiteKey) ? sites : [...sites, savedSiteKey]);
        setSavedSiteTimes((times) => ({ ...times, [savedSiteKey]: formatCompletionTime(new Date().toISOString()) }));
        clearInitialSourceFromUrl();
        setStatus("NFC 태그 처리가 완료되었습니다.");
        setAlertMessage("NFC 태그 점검이 저장되었습니다.");
      } catch (saveError) {
        handledPayloadRef.current = "";
        setStatus("NFC 태그 처리가 완료되지 않았습니다.");
        setError(saveError instanceof Error ? saveError.message : "NFC 태그 점검을 저장하지 못했습니다.");
      }
    },
    [],
  );

  const saveInspectionSource = useCallback(
    async (source: InspectionSource) => {
      if (presentation === "work") {
        if (workScanOpenRef.current) {
          return;
        }

        workScanOpenRef.current = true;
        setWorkScanOpen(true);
      }

      setSaving(true);
      setError("");
      try {
        if (source.type === "payload") {
          await saveInspectionPayload(source.value);
          return;
        }

        setStatus("NFC 태그 자료를 읽었습니다. 점검 위치를 확인하는 중입니다.");
        const payload = await fetchInspectionSitePayload(source.value);
        await saveInspectionPayload(payload);
      } catch (saveError) {
        setStatus("NFC 태그 처리가 완료되지 않았습니다.");
        setError(saveError instanceof Error ? saveError.message : "점검 위치 정보를 불러오지 못했습니다.");
      } finally {
        setSaving(false);
      }
    },
    [presentation, saveInspectionPayload],
  );

  useEffect(() => {
    if (isAppContext === null) {
      return;
    }

    const initialSource = resumeScanAfterUrl ? null : getInitialSourceFromUrl();
    if (initialSource) {
      const userAgent = navigator.userAgent;
      const isSafari = /\bVersion\/[\d.]+.*\bSafari\//.test(userAgent)
        && !/\b(?:Chrome|Chromium|CriOS|Edg|EdgA|EdgiOS|Firefox|FxiOS|OPR|OPiOS|DuckDuckGo)\//i.test(userAgent)
        && !isCurrentInAppBrowser();
      if (!isAppContext && !isSafari) {
        setShowAppRequired(true);
        return;
      }

      pendingUrlScanRef.current = true;
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) void saveInspectionSource(initialSource);
      });
      return () => { cancelled = true; };
    }

    if (nativeNfc) {
      if (!canScanNative) return;
      let cancelled = false;

      async function scan() {
        if (cancelled || !nativeNfc) return;
        setNativeScanning(true);
        setStatus(nfcScanPrompt);
        setError("");
        try {
          const result = await nativeNfc.scanTag();
          if (cancelled) return;

          setNativeScanning(false);
          if (result.cancelled) {
            setStatus(presentation === "work"
              ? "NFC 읽기가 취소되었습니다. 점검지를 터치해 다시 시도해 주세요."
              : "NFC 읽기가 취소되었습니다. 점검 화면을 다시 열어 주세요.");
            return;
          }
          const source = extractSourceFromReading({
            message: { records: result.records.map((data) => ({ recordType: "text", data })) },
          });
          if (!source) throw new Error("NFC 태그 내용을 읽을 수 없습니다.");
          await saveInspectionSource(source);
        } catch (scanError) {
          if (cancelled) return;
          setNativeScanning(false);
          setError(scanError instanceof Error ? scanError.message : "NFC 태그를 읽지 못했습니다.");
        }
      }

      queueMicrotask(() => void scan());
      return () => { cancelled = true; };
    }

    const nfcWindow = window as NfcWindow;
    if (!nfcWindow.NDEFReader) {
      const statusTimer = window.setTimeout(() => {
        setStatus("이 브라우저에서는 NFC 태그 읽기를 사용할 수 없습니다.");
      }, 0);
      return () => window.clearTimeout(statusTimer);
    }

    const reader = new nfcWindow.NDEFReader();
    reader.onreading = (event) => {
      if (workScanOpenRef.current) {
        return;
      }
      const source = extractSourceFromReading(event);
      if (!source) {
        setError("NFC 태그 내용을 읽을 수 없습니다.");
        return;
      }
      setStatus("NFC 태그 자료를 읽었습니다.");
      void saveInspectionSource(source);
    };
    reader.onreadingerror = () => {
      if (!workScanOpenRef.current) {
        setError("NFC 태그를 읽지 못했습니다. 다시 태그해주세요.");
      }
    };

    reader
      .scan()
      .then(() => {
        if (!workScanOpenRef.current) {
          setStatus("화면이 켜진 상태에서 태그에 가까이 대주세요.");
        }
      })
      .catch((scanError) => {
        setStatus("NFC 태그 읽기를 시작하지 못했습니다.");
        setError(scanError instanceof Error ? scanError.message : "NFC 태그 읽기를 시작하지 못했습니다.");
      });
  }, [canScanNative, isAppContext, nativeNfc, nativeScanAttempt, presentation, resumeScanAfterUrl, saveInspectionSource]);

  function closeWorkScan() {
    setAlertMessage("");
    setError("");
    setStatus(nfcScanPrompt);
    handledPayloadRef.current = "";
    workScanOpenRef.current = false;
    setWorkScanOpen(false);

    if (pendingUrlScanRef.current) {
      pendingUrlScanRef.current = false;
      clearInitialSourceFromUrl();
      setResumeScanAfterUrl(true);
    } else if (nativeNfc) {
      setNativeScanAttempt((attempt) => attempt + 1);
    }
  }

  function handleSuccessAlertClose() {
    setAlertMessage("");
    window.history.go(0);
  }

  function specialRemarksHref(siteId: string) {
    return `/guard/main/special-remarks?inspectionSiteId=${encodeURIComponent(siteId)}`;
  }

  if (presentation === "work") {
    const totalCount = currentList?.sites.length ?? 0;
    const completedCount = currentList?.sites.filter((site) => {
      const siteKey = `${listKey}:${site.id}`;
      return currentList.completed.includes(site.id) || savedSites.includes(siteKey);
    }).length ?? 0;
    const completionPercentage = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

    return (
      <main className={styles.workPage}>
        <section aria-labelledby="guard-work-title" className={styles.workCard}>
          <div className={styles.headingRow}>
            <h1 className={styles.heading} id="guard-work-title">{title}</h1>
            <p className={styles.progress}>{completedCount}/{totalCount}완료 ({completionPercentage}%)</p>
          </div>

          <div className={styles.description}>
            <p className={styles.descriptionText}>
              {nativeNfc ? "아이폰 위쪽을 점검 스티커에 대면 점검 기록이 저장됩니다." : "점검지를 터치해 화면을 다시 불러온 뒤 NFC 스티커를 태깅해 주세요."}
            </p>
          </div>

          <div className={styles.worksiteGuidance}>
            <div className={styles.worksiteLabel}>
              <p>
                <span>근무지</span>{" "}
                <strong>{worksiteName}</strong>
              </p>
            </div>
            <div className={styles.worksiteNotice}>
              <p>✓ 휴대폰 케이스에 교통카드나 다른 카드가<br /> 있으면 인식이 안 될 수 있습니다.</p>
              <p aria-live="polite" className={error ? styles.error : nativeScanning ? styles.nfcReading : undefined} role={error ? "alert" : "status"}>
                {workScanOpen || nativeScanning ? nfcScanPrompt : error || status}
              </p>
            </div>
          </div>

          <div aria-label="NFC 체크포인트 목록" className={styles.checkpointList}>
            {!worksiteId || !employeeId ? <p className={styles.message}>배정된 근무지 정보가 없습니다.</p>
              : !currentList ? <p className={styles.message} role="status">현장 목록을 불러오는 중입니다.</p>
              : currentList.error ? <p className={styles.error} role="alert">{currentList.error}</p>
              : currentList.sites.length === 0 ? <p className={styles.message}>등록된 현장이 없습니다.</p>
              : currentList.sites.map((site) => {
                const siteKey = `${listKey}:${site.id}`;
                const completed = currentList.completed.includes(site.id) || savedSites.includes(siteKey);
                const completionTime = currentList.completionTimes[site.id] ?? savedSiteTimes[siteKey] ?? "완료시간 미등록";

                return (
                  <article
                    aria-label={`${site.name} ${completed ? "체크 완료" : "미완료"}`}
                    className={styles.checkpointCard}
                    data-completed={completed}
                    key={site.id}
                  >
                    <button
                      aria-label={`${site.name} · 점검 화면 다시 불러오기`}
                      className={styles.checkpointReload}
                      disabled={nativeScanning || workScanOpen}
                      onClick={() => window.history.go(0)}
                      type="button"
                    />
                    <div className={styles.checkpointDetails}>
                      <h2 className={styles.checkpointTitle}>{site.name}</h2>
                      <p className={styles.checkpointTime}>{completionTime}</p>
                    </div>
                    <div className={styles.checkpointActions}>
                      <span className={`${styles.status} ${completed ? styles.completedStatus : styles.incompleteStatus}`}>
                        {completed ? (
                          // Runtime-served local SVG keeps the inspection status icon stable.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img alt="" className={styles.checkIcon} height="16" src="/guard-assets/check-square-complete.svg" width="16" />
                        ) : null}
                        {completed ? "체크 완료" : "미완료"}
                      </span>
                      {completed && (
                        <Button asChild size="sm" variant="outline" style={{ minHeight: 0, height: "auto", paddingBlock: "calc((3em - 1lh - 2px) / 4)" }}>
                          <Link className={styles.checkpointRemarks} href={specialRemarksHref(site.id)}>특이사항</Link>
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
          </div>
        </section>

        <Dialog open={workScanOpen}>
          <DialogContent className="max-w-md" showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>NFC 점검</DialogTitle>
              <DialogDescription aria-live="polite">
                {error || alertMessage || status}
              </DialogDescription>
            </DialogHeader>
            {!saving && (
              <DialogFooter className="flex-row justify-end">
                {alertMessage ? (
                  <>
                    <Button type="button" onClick={closeWorkScan}>완료</Button>
                    {nfcPayload && (
                      <Button asChild variant="outline">
                        <Link href={specialRemarksHref(nfcPayload.siteId)}>특이사항</Link>
                      </Button>
                    )}
                  </>
                ) : (
                  <Button type="button" onClick={closeWorkScan}>닫기</Button>
                )}
              </DialogFooter>
            )}
          </DialogContent>
        </Dialog>
        <AlertModal
          isOpen={showAppRequired}
          onClose={() => setShowAppRequired(false)}
          title="근무자앱에서 처리해 주세요"
          description="현재 웹브라우저로 열렸습니다. 이 주소에서는 점검 기록을 저장하지 않습니다. 홈 화면의 ‘올바름 근무자’ 앱을 실행한 뒤 순찰 화면에서 NFC 태그를 다시 태깅해 주세요."
        />
      </main>
    );
  }

  return (
    <div className="mx-auto max-w-[61.25rem] w-full px-5 py-[5rem]">
      <div className="max-w-[37.5rem] mx-auto space-y-6">
        <header>
          <h1 className="text-[2.25rem] font-semibold leading-[1.1]">{title}</h1>
          <p className="mt-2 text-[1.125rem] text-muted-foreground">NFC 스티커를 태그하면 점검 기록을 저장합니다.</p>
        </header>

        <section className="bg-muted/40 rounded-xl p-[1.5rem] border border-border/50 space-y-5">
          <div className="rounded-[0.75rem] border border-border/50 bg-background p-4 space-y-2">
            <p
              role="status"
              className={`text-[0.875rem] font-semibold text-muted-foreground ${nativeScanning ? styles.nfcReading : ""}`}
            >
              {saving ? "저장 중..." : status}
            </p>
            {nfcPayload ? (
              <div className="grid gap-1 text-[0.9375rem]">
                <span className="font-semibold">{nfcPayload.siteName}</span>
                <span className="text-muted-foreground">{nfcPayload.worksiteName}</span>
              </div>
            ) : null}
            {error ? <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p> : null}
          </div>
        </section>
        <section aria-label="NFC체크포인트 목록" className="bg-muted/40 rounded-xl p-6 border border-border/50">
          <h2 className="font-semibold mb-4">NFC체크포인트</h2>
          {!worksiteId || !employeeId ? <p>배정된 근무지 정보가 없습니다.</p>
            : !currentList ? <p role="status">현장 목록을 불러오는 중입니다.</p>
            : currentList.error ? <p role="alert">{currentList.error}</p>
            : currentList.sites.length === 0 ? <p>등록된 현장이 없습니다.</p>
            : <ul className="divide-y divide-border">
              {currentList.sites.map((site) => (
                <li key={site.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0 break-words">{site.name}</span>
                  {(currentList.completed.includes(site.id) || savedSites.includes(`${listKey}:${site.id}`)) && <span className="shrink-0 text-sm font-semibold text-primary">점검완료</span>}
                </li>
              ))}
            </ul>}
        </section>
      </div>

      <AlertModal
        isOpen={Boolean(alertMessage)}
        onClose={handleSuccessAlertClose}
        title="알림"
        description={alertMessage}
      />
      <AlertModal
        isOpen={showAppRequired}
        onClose={() => setShowAppRequired(false)}
        title="근무자앱에서 처리해 주세요"
        description="현재 웹브라우저로 열렸습니다. 이 주소에서는 점검 기록을 저장하지 않습니다. 홈 화면의 ‘올바름 근무자’ 앱을 실행한 뒤 순찰 화면에서 NFC 태그를 다시 태깅해 주세요."
      />
    </div>
  );
}
