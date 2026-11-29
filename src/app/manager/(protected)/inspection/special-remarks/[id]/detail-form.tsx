"use client";

import type { DetailViewProps } from "@/components/modals/detail-modal-link";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import ManagerLoadingMessage from "../../../manager-loading-message";
import ConfirmModal from "@/components/modals/confirm-modal";

type PageProps = {
  params?: Promise<{ id: string }>;
};

type SpecialRemarkReport = {
  id: string;
  reported_at: string;
  employee_name: string;
  content: string;
  photo_url: string | null;
  photo_urls?: string[] | null;
  processing_status: "Y" | "N";
  gps_info: { latitude: number; longitude: number } | null;
};

function formatDateTime(value: string) {
  if (!value) {
    return "";
  }

  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(new Date(value));
}

function getPhotoUrls(report: Pick<SpecialRemarkReport, "photo_url" | "photo_urls">) {
  return report.photo_urls?.length ? report.photo_urls : report.photo_url ? [report.photo_url] : [];
}

async function fetchReport(id: string) {
  const response = await fetch(`/api/inspection/special-remarks/${encodeURIComponent(id)}`);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error ?? "특이사항을 불러오지 못했습니다.");
  }

  return payload.report as SpecialRemarkReport;
}

export default function SpecialRemarkDetailPage({ params, recordId, modal = false, onClose, onSaved, onDeleted }: PageProps & DetailViewProps) {
  const router = useRouter();
  const [reportId, setReportId] = useState("");
  const [report, setReport] = useState<SpecialRemarkReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [completeConfirmOpen, setCompleteConfirmOpen] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const [address, setAddress] = useState("");
  const [loadingAddress, setLoadingAddress] = useState(false);

  useEffect(() => {
    let ignore = false;

    async function loadReport() {
      try {
        const { id } = recordId ? { id: recordId } : await params!;
        if (!ignore) {
          setReportId(id);
        }
        const nextReport = await fetchReport(id);
        if (!ignore) {
          setReport(nextReport);
        }
      } catch (loadError) {
        if (!ignore) {
          setError(loadError instanceof Error ? loadError.message : "특이사항을 불러오지 못했습니다.");
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    void loadReport();

    return () => {
      ignore = true;
    };
  }, [params, recordId]);

  useEffect(() => {
    if (!report || !report.gps_info) {
      return;
    }

    const { latitude, longitude } = report.gps_info;
    let ignore = false;

    async function loadAddress() {
      setLoadingAddress(true);
      try {
        const response = await fetch(
          `/api/kakao/reverse-geocode?lat=${encodeURIComponent(latitude)}&lng=${encodeURIComponent(longitude)}`
        );
        const payload = await response.json();
        if (!ignore && response.ok && payload.address) {
          setAddress(payload.address);
        }
      } catch (err) {
        console.error("Reverse geocoding error:", err);
      } finally {
        if (!ignore) {
          setLoadingAddress(false);
        }
      }
    }

    void loadAddress();

    return () => {
      ignore = true;
    };
  }, [report]);

  async function handleComplete() {
    if (!reportId || completing || deleting || report?.processing_status === "Y") return;
    setCompleting(true);
    setError("");
    try {
      const response = await fetch(
        "/api/inspection/special-remarks/" + encodeURIComponent(reportId),
        { method: "PATCH" },
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "처리상태를 변경하지 못했습니다.");
      setReport(payload.report);
      onSaved?.(payload.report);
    } catch (completionError) {
      setError(completionError instanceof Error ? completionError.message : "처리상태를 변경하지 못했습니다.");
    } finally {
      setCompleting(false);
      setCompleteConfirmOpen(false);
    }
  }

  async function handleDelete() {
    if (!reportId || deleting) {
      return;
    }

    setDeleting(true);
    setError("");
    try {
      const response = await fetch(`/api/inspection/special-remarks/${encodeURIComponent(reportId)}`, {
        method: "DELETE",
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? "특이사항을 삭제하지 못했습니다.");
      }

      if (onDeleted) {
        onDeleted();
        return;
      }
      router.push("/manager/inspection/special-remarks");
      router.refresh();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "특이사항을 삭제하지 못했습니다.");
    } finally {
      setDeleting(false);
      setDeleteConfirmOpen(false);
    }
  }

  return (
    <section className="space-y-[1.5rem]">
      {!modal ? <header>
        <h1 className="text-[1.75rem] leading-[1.2]">특이사항 상세</h1>
      </header> : null}

      <section className="manager-section bg-muted/40 rounded-xl border border-border/50">
        {loading ? (
          <ManagerLoadingMessage />
        ) : error && !report ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive text-center">{error}</p>
        ) : report ? (
          <div className="space-y-5">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-[0.75rem] border border-border bg-background p-4">
                <p className="text-[0.8125rem] font-semibold text-muted-foreground">점검일시</p>
                <p className="mt-1 text-[1.0625rem] font-semibold">{formatDateTime(report.reported_at)}</p>
              </div>
              <div className="rounded-[0.75rem] border border-border bg-background p-4">
                <p className="text-[0.8125rem] font-semibold text-muted-foreground">점검자</p>
                <p className="mt-1 text-[1.0625rem] font-semibold">{report.employee_name}</p>
              </div>
              <div className="rounded-[0.75rem] border border-border bg-background p-4">
                <p className="text-[0.8125rem] font-semibold text-muted-foreground">보고 위치 (GPS)</p>
                <p className="mt-1 text-[1.0625rem] font-semibold">
                  {report.gps_info
                    ? address || (loadingAddress ? "주소 조회 중..." : `${report.gps_info.latitude.toFixed(6)}, ${report.gps_info.longitude.toFixed(6)}`)
                    : "기록 없음"}
                </p>
              </div>
            </div>

            <div className="rounded-[0.75rem] border border-border bg-background p-4">
              <p className="text-[0.8125rem] font-semibold text-muted-foreground">특이사항내용</p>
              <p className="mt-3 whitespace-pre-wrap text-[1rem] leading-relaxed">{report.content}</p>
            </div>

            <div className="rounded-[0.75rem] border border-border bg-background p-4">
              <p className="text-[0.8125rem] font-semibold text-muted-foreground">첨부사진</p>
              {getPhotoUrls(report).length > 0 ? (
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {getPhotoUrls(report).map((photoUrl, index) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt={index === 0 ? "첨부사진" : `첨부사진 ${index + 1}`}
                      className="max-h-[70vh] w-full rounded-[0.75rem] object-contain"
                      key={`${photoUrl}-${index}`}
                      src={photoUrl}
                    />
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-muted-foreground">첨부사진이 없습니다.</p>
              )}
            </div>

            {error ? <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p> : null}

            <div className="rounded-[0.75rem] border border-border bg-background p-4">
              <p className="text-[0.8125rem] font-semibold text-muted-foreground">처리상태</p>
              <p className="mt-2 text-[1rem] font-semibold">{report.processing_status === "Y" ? "처리완료" : "미처리"}</p>
            </div>

            <div className="flex justify-end gap-3">
              <Button hidden={report.processing_status === "Y"} disabled={completing || deleting} onClick={() => setCompleteConfirmOpen(true)} type="button">
                {completing ? "처리 중..." : "처리완료"}
              </Button>
              <Button className="inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50" disabled={deleting || completing} onClick={() => setDeleteConfirmOpen(true)} type="button" variant="outline">
                삭제
              </Button>
              <Button
                className="inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50 md:ml-auto"
                onClick={() => onClose ? onClose() : router.push("/manager/inspection/special-remarks")}
                type="button"
                variant="outline"
              >
                {modal ? "닫기" : "목록"}
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <ConfirmModal
        isOpen={completeConfirmOpen}
        onClose={() => setCompleteConfirmOpen(false)}
        onConfirm={handleComplete}
        title="처리완료로 변경할까요?"
        confirmLabel="확인"
        cancelLabel="취소"
        loading={completing}
        loadingLabel="처리 중..."
      />
      <ConfirmModal
        isOpen={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleDelete}
        title="특이사항 보고를 삭제하시겠습니까?"
        description="삭제하면 특이사항 보고와 연결된 사진이 함께 제거됩니다."
        loading={deleting}
        loadingLabel="삭제처리중입니다..."
      />
    </section>
  );
}
