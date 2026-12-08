"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

declare global {
  interface NDEFReadingEvent {
    message: {
      records: Array<{ recordType: string; data?: DataView | string }>;
    };
  }

  interface NDEFReader {
    write(
      message: string | { records: Array<{ recordType: string; data: string }> },
      options?: { signal: AbortSignal }
    ): Promise<void>;
    scan(options?: { signal: AbortSignal }): Promise<void>;
    onreading: ((event: NDEFReadingEvent) => void) | null;
    onreadingerror: (() => void) | null;
  }
  interface Window {
    NDEFReader?: new () => NDEFReader;
  }
}

function buildNfcUrl(siteId: string) {
  return `${window.location.origin}/guard/main/inspection-nfc?s=${encodeURIComponent(siteId)}`;
}

export default function InspectionNfcWriter({ siteId, className = "" }: { siteId: string; className?: string }) {
  const [nfcUrl, setNfcUrl] = useState("");
  const [isWritingNfc, setIsWritingNfc] = useState(false);
  const [nfcWriteStatus, setNfcWriteStatus] = useState<"" | "scanning" | "success" | "error">("");
  const [nfcWriteError, setNfcWriteError] = useState("");
  const [nfcAbortController, setNfcAbortController] = useState<AbortController | null>(null);
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    return () => {
      if (nfcAbortController) {
        nfcAbortController.abort();
      }
    };
  }, [nfcAbortController]);

  function handleNfcUrl() {
    if (!siteId || isWritingNfc) {
      return;
    }
    const url = buildNfcUrl(siteId);
    setCopyStatus("");
    setNfcUrl(url);
    void handleWriteNfc(url);
  }

  async function handleWriteNfc(url: string) {
    if (typeof window === "undefined") return;

    setNfcWriteError("");
    setNfcWriteStatus("scanning");
    setIsWritingNfc(true);

    if (!window.NDEFReader) {
      setNfcWriteStatus("error");
      setNfcWriteError("이 브라우저/기기는 NFC 쓰기 기능을 지원하지 않습니다. (Android Chrome 등을 사용해 주세요.)");
      return;
    }

    const controller = new AbortController();
    setNfcAbortController(controller);

    try {
      const NDEFReader = window.NDEFReader;
      const ndef = new NDEFReader();

      await ndef.write(
        {
          records: [
            {
              recordType: "url",
              data: url,
            },
          ],
        },
        { signal: controller.signal },
      );

      setNfcWriteStatus("success");
      setTimeout(() => {
        setIsWritingNfc(false);
        setNfcUrl("");
        setNfcWriteStatus("");
      }, 1500);
    } catch (err: unknown) {
      const errorName = err && typeof err === "object" && "name" in err ? (err as { name: string }).name : "";
      const errorMessage = err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : "NFC 카드 쓰기 중 오류가 발생했습니다.";

      if (errorName !== "AbortError") {
        setNfcWriteStatus("error");
        setNfcWriteError(errorMessage || "NFC 카드 쓰기 중 오류가 발생했습니다.");
      }
    } finally {
      setNfcAbortController(null);
    }
  }

  function handleCancelNfcWrite() {
    if (nfcAbortController) {
      nfcAbortController.abort();
    }
    setIsWritingNfc(false);
    setNfcUrl("");
    setNfcWriteStatus("");
    setNfcWriteError("");
  }

  async function handleCopyNfcUrl() {
    try {
      await navigator.clipboard.writeText(nfcUrl);
      setCopyStatus("NFC URL이 복사되었습니다.");
    } catch {
      setCopyStatus("자동 복사에 실패했습니다. NFC URL을 길게 눌러 복사해 주세요.");
    }
  }

  return (
    <>
      <Button className={`inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50 ${className}`} onClick={handleNfcUrl} type="button" variant="outline">
        NFC 쓰기
      </Button>
      <Dialog open={isWritingNfc} onOpenChange={(open) => !open && handleCancelNfcWrite()}>
        <DialogContent className="max-w-[30rem] text-center" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>NFC 카드 쓰기</DialogTitle>
            <DialogDescription>상태 안내에 따라 NFC 카드를 기기에 가까이 대어주세요.</DialogDescription>
          </DialogHeader>
            <div className="mt-4 space-y-2 text-left">
              <label className="text-sm font-medium" htmlFor="inspection-nfc-url">NFC URL</label>
              <Textarea id="inspection-nfc-url" className="w-full min-h-[7rem] break-all" readOnly value={nfcUrl} />
            </div>

            {nfcWriteStatus === "scanning" && (
              <div className="mt-6 space-y-4">
                <div className="mx-auto h-12 w-12 animate-pulse rounded-full bg-primary/20 flex items-center justify-center text-primary text-[1.5rem]">
                  📡
                </div>
                <p className="text-[1rem] text-muted-foreground leading-relaxed">
                  NFC 카드(스티커)를 디바이스 뒷면이나<br />NFC 리더기 근처에 대어 주세요.
                </p>
                <p className="text-[0.8125rem] text-muted-foreground animate-pulse">
                  인식 대기 중...
                </p>
              </div>
            )}

            {nfcWriteStatus === "success" && (
              <div className="mt-6 space-y-4">
                <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center text-primary text-[1.5rem]">
                  ✓
                </div>
                <p className="text-[1rem] font-semibold text-primary">
                  NFC 쓰기 완료!
                </p>
                <p className="text-[0.875rem] text-muted-foreground">
                  성공적으로 작성되었습니다. 창을 닫습니다.
                </p>
              </div>
            )}

            {nfcWriteStatus === "error" && (
              <div className="mt-6 space-y-4">
                <div className="mx-auto h-12 w-12 rounded-full bg-destructive/10 flex items-center justify-center text-destructive text-[1.5rem]">
                  ⚠
                </div>
                <p className="text-[1rem] font-semibold text-destructive">
                  NFC 쓰기 실패
                </p>
                <p className="text-[0.875rem] text-muted-foreground leading-relaxed px-2">
                  {nfcWriteError}
                </p>
              </div>
            )}

            <div className="mt-8 grid grid-cols-2 gap-2">
              <Button
                className="inline-flex min-h-10 w-full items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50"
                onClick={handleCancelNfcWrite}
                type="button"
                variant="outline"
              >
                {nfcWriteStatus === "success" ? "닫기" : "취소"}
              </Button>
              <Button className="min-h-10" disabled={!nfcUrl} onClick={handleCopyNfcUrl} type="button">
                복사
              </Button>
            </div>
            <p className="text-sm text-muted-foreground empty:sr-only" role="status">{copyStatus}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
