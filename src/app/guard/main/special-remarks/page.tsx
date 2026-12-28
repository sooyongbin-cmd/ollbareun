"use client";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getWorkerIOSPlugin } from "@/lib/worker-ios";
import { CameraIcon, CheckIcon, MicIcon, SendIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readStoredGuardSession, readStoredGuardSessionSnapshot, subscribeToGuardSessionChange } from "../../guard-session-storage";
import { clearGuardSiteCache, guardSiteSessionKey, isSiteOptions, readGuardSiteCache, writeGuardSiteCache } from "../../guard-site-cache";

type GuardSession = {
  createdAt?: string;
  employee?: {
    id?: string;
    name?: string;
  };
  worksite?: {
    id?: string;
    name?: string;
  };
};

type SpeechRecognitionConstructor = new () => SpeechRecognition;

type SpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionResult = ArrayLike<{ transcript: string }>;

type SpeechRecognitionEvent = {
  results: ArrayLike<SpeechRecognitionResult>;
};

type SpeechRecognitionErrorEvent = {
  error?: string;
  message?: string;
};

function createNativeSpeechRecognition(plugin: NonNullable<ReturnType<typeof getWorkerIOSPlugin>>): SpeechRecognition | null {
  const startSpeechRecognition = plugin.startSpeechRecognition?.bind(plugin);
  const stopSpeechRecognition = plugin.stopSpeechRecognition?.bind(plugin);
  if (!startSpeechRecognition || !stopSpeechRecognition) return null;

  let active: { id: string; stopped: boolean } | null = null;
  const recognition: SpeechRecognition = {
    lang: "ko-KR",
    interimResults: true,
    continuous: false,
    onresult: null,
    onerror: null,
    onend: null,
    start() {
      const session = { id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, stopped: false };
      active = session;

      function showTranscript(transcript: string) {
        if (active === session && transcript.trim()) {
          recognition.onresult?.({ results: [[{ transcript }]] });
        }
      }

      const recognize = async () => {
        let listener: { remove(): Promise<void> } | undefined;
        try {
          listener = await plugin.addListener("speechResult", (result) => {
            if (result.sessionId === session.id) showTranscript(result.transcript);
          });
          if (session.stopped || active !== session) return;
          const result = await startSpeechRecognition({ sessionId: session.id });
          showTranscript(result.transcript);
        } catch (error) {
          if (active === session && !session.stopped) {
            const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
              ? error.message : undefined;
            recognition.onerror?.({ error: "service-not-allowed", message });
          }
        } finally {
          if (listener) void listener.remove().catch(() => {});
          if (active === session) {
            active = null;
            recognition.onend?.();
          }
        }
      };

      void recognize();
    },
    stop() {
      if (!active || active.stopped) return;
      active.stopped = true;
      void stopSpeechRecognition({ sessionId: active.id }).catch(() => {});
    },
  };
  return recognition;
}

type CapturedPhoto = {
  id: string;
  dataUrl: string;
  selected: boolean;
};

const MAX_PHOTO_BYTES = 500 * 1024;
const PHOTO_COMPRESSION_ATTEMPTS = [
  { maxSide: 1280, quality: 0.82 },
  { maxSide: 1024, quality: 0.78 },
  { maxSide: 900, quality: 0.74 },
  { maxSide: 800, quality: 0.7 },
  { maxSide: 720, quality: 0.66 },
  { maxSide: 640, quality: 0.62 },
];

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

async function startCamera(video: HTMLVideoElement) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("카메라를 사용할 수 없습니다.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

function getDataUrlSizeBytes(dataUrl: string) {
  const base64 = dataUrl.split(",")[1] ?? "";
  return Math.floor((base64.length * 3) / 4);
}

function captureCompressedPhoto(video: HTMLVideoElement) {
  const sourceWidth = video.videoWidth || 1280;
  const sourceHeight = video.videoHeight || 960;
  const sourceMaxSide = Math.max(sourceWidth, sourceHeight);

  for (const attempt of PHOTO_COMPRESSION_ATTEMPTS) {
    const scale = Math.min(1, attempt.maxSide / sourceMaxSide);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("사진을 촬영하지 못했습니다.");
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", attempt.quality);

    if (getDataUrlSizeBytes(dataUrl) <= MAX_PHOTO_BYTES) {
      return dataUrl;
    }
  }

  throw new Error("첨부사진은 500KB 이하로 촬영해주세요.");
}

export default function GuardSpecialRemarksPage() {
  const router = useRouter();
  const reportingRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const shutterAudioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speechStopRequestedRef = useRef(false);
  const speechRestartTimerRef = useRef<number | null>(null);
  const photoIdRef = useRef(0);
  const storedSession = useSyncExternalStore(subscribeToGuardSessionChange, readStoredGuardSessionSnapshot, () => null);
  let session: GuardSession | null = null;
  try { session = storedSession ? JSON.parse(storedSession) as GuardSession : null; } catch { /* Invalid stored session. */ }
  const worksiteId = session?.worksite?.id;
  const siteKey = guardSiteSessionKey(session);
  const [siteList, setSiteList] = useState<{ key: string; sites: { id: string; name: string }[] | null; error: string } | null>(null);
  const [selection, setSelection] = useState<{ key: string; value: string; chosen: boolean } | null>(null);
  const sites = siteList?.key === siteKey ? siteList.sites : null;
  const siteError = siteList?.key === siteKey ? siteList.error : "";
  const inspectionSiteId = selection?.key === siteKey && sites?.some((site) => site.id === selection.value) ? selection.value : "";
  const [content, setContent] = useState("");
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [cameraStatus, setCameraStatus] = useState("카메라를 준비하고 있습니다.");
  const [listening, setListening] = useState(false);
  const [continuousSpeechEnabled, setContinuousSpeechEnabled] = useState(false);
  const [savingProvider, setSavingProvider] = useState<"resend" | "formspree" | "naver" | "push" | null>(null);
  const [error, setError] = useState("");
  const [alertMessage, setAlertMessage] = useState("");
  const [reportFailed, setReportFailed] = useState(false);
  const saving = savingProvider !== null;

  useEffect(() => {
    if (!siteKey || !worksiteId) return;
    const controller = new AbortController();
    const preselectedId = new URLSearchParams(window.location.search).get("inspectionSiteId") ?? "";
    const cached = readGuardSiteCache("remarks", siteKey, isSiteOptions);
    function isCurrent() {
      return !controller.signal.aborted && guardSiteSessionKey(readStoredGuardSession()) === siteKey;
    }
    function applyOptions(options: { id: string; name: string }[]) {
      setSiteList({ key: siteKey!, sites: options, error: "" });
      setSelection((previous) => {
        // User choice wins over URL defaults; a deleted choice is cleared.
        const old = previous?.key === siteKey ? previous : null;
        const desired = old?.chosen ? old.value : preselectedId;
        return { key: siteKey!, value: options.some((site) => site.id === desired) ? desired : "", chosen: old?.chosen ?? false };
      });
    }
    if (cached) applyOptions(cached);
    async function loadSites() {
      try {
        const response = await fetch(`/api/guard/special-remarks/sites?worksiteId=${encodeURIComponent(worksiteId!)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!isCurrent()) return;
        if ([401, 403, 404].includes(response.status)) {
          clearGuardSiteCache("remarks", siteKey!);
          setSiteList({ key: siteKey!, sites: null, error: "점검지 목록을 조회할 권한이 없습니다." });
          setSelection(null);
          return;
        }
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "점검지 목록을 불러오지 못했습니다.");
        if (!isCurrent()) return;
        if (!isSiteOptions(payload.sites)) throw new Error("점검지 목록을 불러오지 못했습니다.");
        writeGuardSiteCache("remarks", siteKey!, payload.sites);
        applyOptions(payload.sites);
      } catch (loadError) {
        if (!isCurrent()) return;
        const message = loadError instanceof Error ? loadError.message : "점검지 목록을 불러오지 못했습니다.";
        setSiteList({ key: siteKey!, sites: cached, error: cached ? "최신 점검지를 불러오지 못했습니다. 이전 목록을 표시합니다." : message });
      }
    }
    void loadSites();
    return () => controller.abort();
  }, [siteKey, worksiteId]);

  function finishSpeech() {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    recognitionRef.current = null;
    speechStopRequestedRef.current = true;
    if (speechRestartTimerRef.current !== null) {
      window.clearTimeout(speechRestartTimerRef.current);
      speechRestartTimerRef.current = null;
    }
    recognition.stop();
    setListening(false);
  }

  useEffect(() => {
    let cancelled = false;

    async function prepareCamera() {
      if (!videoRef.current) {
        return;
      }

      try {
        const stream = await startCamera(videoRef.current);
        if (!cancelled) {
          streamRef.current = stream;
          setCameraStatus("촬영 버튼을 눌러 첨부사진을 저장하세요.");
        }
      } catch (cameraError) {
        if (!cancelled) {
          setCameraStatus("카메라를 사용할 수 없습니다.");
          setError(cameraError instanceof Error ? cameraError.message : "카메라를 사용할 수 없습니다.");
        }
      }
    }

    void prepareCamera();

    return () => {
      cancelled = true;
      speechStopRequestedRef.current = true;
      if (speechRestartTimerRef.current !== null) {
        window.clearTimeout(speechRestartTimerRef.current);
        speechRestartTimerRef.current = null;
      }
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/guard/configs/special_001", { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!controller.signal.aborted && typeof data?.enabled === "boolean") {
          setContinuousSpeechEnabled(data.enabled);
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, []);

  function handleSpeech() {
    if (listening) {
      speechStopRequestedRef.current = true;
      if (speechRestartTimerRef.current !== null) {
        window.clearTimeout(speechRestartTimerRef.current);
        speechRestartTimerRef.current = null;
      }

      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const plugin = getWorkerIOSPlugin();
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    const recognition = plugin ? createNativeSpeechRecognition(plugin) : Recognition ? new Recognition() : null;
    if (!recognition) {
      setError(plugin
        ? "음성 입력을 사용하려면 올바름 근무자 iPhone 앱을 최신 버전으로 업데이트해 주세요."
        : "이 브라우저는 음성 입력을 지원하지 않습니다. 텍스트를 직접 입력해주세요.");
      return;
    }

    speechStopRequestedRef.current = false;

    recognition.lang = "ko-KR";
    recognition.interimResults = true;
    recognition.continuous = continuousSpeechEnabled;
    let baseContent = content;
    let displayedContent = content;
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return;
      // Each event contains the current session's complete, revisable transcript.
      const transcript = Array.from(event.results, (result) => result[0]?.transcript.trim())
        .filter(Boolean)
        .join(" ");
      displayedContent = [baseContent, transcript].filter(Boolean).join("\n");
      setContent(displayedContent);
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        speechStopRequestedRef.current = true;
        setListening(false);
      }
      setError(plugin && event.message ? event.message : "음성을 인식하지 못했습니다. 다시 시도해주세요.");
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      baseContent = displayedContent;
      if (continuousSpeechEnabled && !speechStopRequestedRef.current) {
        if (speechRestartTimerRef.current !== null) {
          return;
        }

        speechRestartTimerRef.current = window.setTimeout(() => {
          speechRestartTimerRef.current = null;
          if (speechStopRequestedRef.current || recognitionRef.current !== recognition) {
            return;
          }

          try {
            recognition.start();
          } catch (recognitionError) {
            speechStopRequestedRef.current = true;
            setListening(false);
            setError(
              recognitionError instanceof Error
                ? recognitionError.message
                : "음성 입력을 다시 시작하지 못했습니다.",
            );
          }
        }, 0);
        return;
      }

      recognitionRef.current = null;
      setListening(false);
    };
    recognitionRef.current = recognition;
    setListening(true);
    setError("");
    recognition.start();
  }

  function playShutterSound() {
    try {
      const audio = shutterAudioRef.current ?? new Audio("/guard-assets/camera-shutter.wav");
      shutterAudioRef.current = audio;
      audio.currentTime = 0;
      void audio.play().catch(() => {});
    } catch {
      // Audio availability should not affect photo capture.
    }
  }

  function handleCapture() {
    if (!videoRef.current) {
      setError("카메라가 준비되지 않았습니다.");
      return;
    }

    try {
      const dataUrl = captureCompressedPhoto(videoRef.current);
      const id = `photo-${photoIdRef.current++}`;
      setPhotos((current) => [...current, { id, dataUrl, selected: true }]);
      setCameraStatus("사진이 촬영되었습니다.");
      setError("");
      playShutterSound();
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "사진을 촬영하지 못했습니다.");
    }
  }

  function handlePhotoToggle(photoId: string) {
    setPhotos((current) => current.map((photo) => (
      photo.id === photoId
        ? { ...photo, selected: !photo.selected }
        : photo
    )));
  }

  async function handleReport(provider: "resend" | "formspree" | "naver" | "push") {
    if (reportingRef.current) return;
    const activeSession = readStoredGuardSession<GuardSession>({ touch: true });
    const employeeId = activeSession?.employee?.id;
    const employeeName = activeSession?.employee?.name;
    const worksiteId = activeSession?.worksite?.id;
    const worksiteName = activeSession?.worksite?.name;

    if (!employeeId || !employeeName || !worksiteName) {
      setError("점검자 또는 근무지 정보가 없습니다.");
      return;
    }

    if (!inspectionSiteId) {
      setError("점검지를 선택하세요.");
      return;
    }

    finishSpeech();
    reportingRef.current = true;
    setReportFailed(false);
    setSavingProvider(provider);
    setError("");
    const selectedPhotoDataUrls = photos.filter((photo) => photo.selected).map((photo) => photo.dataUrl);

    let gpsInfo = null;
    if (typeof window !== "undefined" && navigator.geolocation) {
      try {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            maximumAge: 3000,
            timeout: 6000,
          });
        });
        gpsInfo = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
      } catch (gpsError) {
        console.warn("GPS 정보를 가져오지 못했습니다. GPS 없이 보고서를 제출합니다.", gpsError);
      }
    }

    try {
      const endpoint =
        provider === "formspree"
          ? "/api/guard/special-remarks/report/formspree"
          : provider === "naver"
            ? "/api/guard/special-remarks/report/naver"
            : provider === "push"
              ? "/api/guard/special-remarks/report/push"
            : "/api/guard/special-remarks/report";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          employeeName,
          worksiteId,
          worksiteName,
          inspectionSiteId,
          content,
          photoDataUrl: selectedPhotoDataUrls[0] ?? "",
          photoDataUrls: selectedPhotoDataUrls,
          gpsInfo,
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? "특이사항 보고를 전송하지 못했습니다.");
      }

      if (provider === "push") {
        const delivery = payload.delivery as
          | {
              successCount?: number;
              failedCount?: number;
              unregisteredCount?: number;
              error?: string;
            }
          | undefined;

        const emailMessage = payload.email?.status === "sent"
          ? " NAVER 이메일 보고가 전송되었습니다."
          : " NAVER 이메일 보고에 실패했습니다. " + (payload.email?.error ?? "발송 결과를 확인하지 못했습니다.");

        if (delivery?.error) {
          setAlertMessage(
            `특이사항 보고는 저장되었지만 관리자 푸시알림 전송에 실패했습니다. ${delivery.error}` + emailMessage,
          );
        } else {
          setAlertMessage(
            "특이사항이 관리자에게 보고되었습니다.",
          );
        }
      } else {
        setAlertMessage("특이사항 보고가 전송되었습니다.");
      }
      setContent("");
      setPhotos([]);
    } catch (reportError) {
      setReportFailed(true);
      setAlertMessage(reportError instanceof Error ? reportError.message : "특이사항 보고를 전송하지 못했습니다.");
    } finally {
      reportingRef.current = false;
      setSavingProvider(null);
    }
  }

  return (
    <main className="guard-special-remarks-page">
      <section className="guard-special-remarks-intro-card">
        <h1>특이사항</h1>
        <p>근무 중 특이사항을 작성하여 관리자에게 보고합니다.</p>
      </section>

      <section aria-label="점검지 선택" className="guard-special-remarks-photo-card">
        <label htmlFor="special-remark-site">점검지 (필수)</label>
        <select
          className="w-full rounded-md border border-input bg-background px-3 py-2"
          disabled={saving || !sites?.length}
          id="special-remark-site"
          onChange={(event) => { if (siteKey) setSelection({ key: siteKey, value: event.target.value, chosen: true }); }}
          required
          value={inspectionSiteId}
        >
          <option value="">점검지를 선택하세요</option>
          {sites?.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
        </select>
        {!siteKey ? <p role="alert">배정된 근무지가 없습니다.</p> : siteError ? <p role="alert">{siteError}</p> : !sites ? <p role="status">점검지를 불러오는 중입니다.</p> : null}
        {sites?.length === 0 && <p>현재 근무지에 등록된 점검지가 없습니다.</p>}
      </section>

      <section aria-label="특이사항 입력" className="guard-special-remarks-input-card">
        <div className="guard-special-remarks-input-content">
          <Textarea
            aria-label="특이사항 내용"
            className="guard-special-remarks-textarea"
            id="special-remark-content"
            value={content}
            onChange={(event) => {
              finishSpeech();
              setContent(event.target.value);
            }}
            placeholder={'"1층 로비 유리창 깨짐" 처럼 현장 위치와 특이사항을\n말로 편하게 입력하면, 텍스트로 자동 변환되어\n보고서에 반영됩니다.'}
          />
          <Button
            aria-pressed={listening}
            className={`guard-special-remarks-speech-button${listening ? " is-listening" : ""}`}
            disabled={saving}
            onClick={handleSpeech}
            type="button"
          >
            <MicIcon aria-hidden="true" size={16} />
            {listening ? "음성 입력중" : "음성 입력"}
          </Button>
        </div>
      </section>

      <section aria-label="첨부사진" className="guard-special-remarks-photo-card">
        <div className="guard-special-remarks-camera-frame">
          <video ref={videoRef} muted playsInline />
        </div>
        <p aria-live="polite" className="guard-sr-only">{cameraStatus}</p>
        <Button className="guard-special-remarks-capture-button" onClick={handleCapture} type="button">
          <CameraIcon aria-hidden="true" size={16} />
          촬영
        </Button>
        <p className="guard-special-remarks-photo-instruction">촬영한 사진은 자동으로 선택됩니다. 보고에서 제외할 사진을 터치해 주세요.</p>
        {photos.length > 0 ? (
          <div className="guard-special-remarks-photo-list">
            {photos.map((photo, index) => (
              <button
                aria-label={`사진 ${index + 1} ${photo.selected ? "선택 해제" : "선택"}`}
                aria-pressed={photo.selected}
                className="guard-special-remarks-photo-button"
                key={photo.id}
                onClick={() => handlePhotoToggle(photo.id)}
                type="button"
              >
                {/* Runtime camera captures are data URLs and cannot use next/image optimization. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt={`촬영된 첨부사진 ${index + 1}`} src={photo.dataUrl} />
                <span aria-hidden="true" className={`guard-special-remarks-photo-check ${photo.selected ? "is-selected" : ""}`}>
                  {photo.selected ? <CheckIcon aria-hidden="true" size={15} /> : null}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {error ? <p className="guard-special-remarks-error">{error}</p> : null}
      </section>

      <Button
        className="guard-general-button guard-special-remarks-report-button"
        disabled={saving || !inspectionSiteId || !content.trim()}
        onClick={() => handleReport("push")}
        type="button"
      >
        <SendIcon aria-hidden="true" size={16} />
        {savingProvider === "push" ? "전송 중..." : "보고하기"}
      </Button>

      <Dialog open={saving || Boolean(alertMessage)} onOpenChange={(open) => {
        if (open || saving) return;
        setAlertMessage("");
        if (!reportFailed) router.push("/guard/main");
      }}>
        <DialogContent className="max-w-md" showCloseButton={!saving}>
          <DialogHeader>
            <DialogTitle>알림</DialogTitle>
            <DialogDescription aria-live="polite" className="whitespace-pre-line leading-relaxed">
              {saving ? "특이사항 보고를 처리하고 있습니다." : alertMessage}
            </DialogDescription>
          </DialogHeader>
          {!saving && (
            <DialogFooter className="flex-row justify-end">
              <DialogClose asChild>
                <Button className="w-auto" type="button">확인</Button>
              </DialogClose>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
