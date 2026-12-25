"use client";

import ListResults from "@/components/list-results";

import ConfirmModal from "@/components/modals/confirm-modal";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { calculateMonthlyEducationSummary, countMissingPeriodicEducation } from "@/lib/monthly-education-summary";
import { employeeSummary } from "@/lib/employee-summary";
import ManagerLoadingMessage from "../manager-loading-message";
import { educationTypeLabels, educationTypes, type EducationType } from "@/lib/education-periods";
import type {
  DailyEducationAttendanceRow,
  EducationResourceCounts,
  MonthlyEducationDetailRow,
  MonthlyEducationSummaryRow,
} from "@/lib/safety-education-attendance";

type EducationAttendanceMode = "daily" | "monthly";
const monthlyEducationTypes = ["monthly", "quarterly", "semiannual", "other"] as const;
function currentKstDate() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function currentKstYearMonth() {
  return currentKstDate().slice(0, 7);
}

const completionDateTimeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function formatDailyCompletion(completedAt: string | null, workDate: string) {
  if (!completedAt) return "O";
  const [date, time] = completionDateTimeFormatter.format(new Date(completedAt)).split(" ");
  return date === workDate ? time : `${date} ${time}`;
}

function Mark({ completed, completedLabel = "O", onClick, label }: { completed: boolean; completedLabel?: string; onClick?: () => void; label?: string }) {
  if (!completed && onClick) {
    return (
      <button
        aria-label={label}
        className="cursor-pointer text-left font-semibold text-destructive"
        onClick={onClick}
        style={{ color: "#dc2626" }}
        type="button"
      >
        X
      </button>
    );
  }
  return <span className={completed ? "font-semibold text-muted-foreground" : "text-destructive"}>{completed ? completedLabel : "X"}</span>;
}

function SummaryMark({ completed, onClick, label }: { completed: boolean; onClick?: () => void; label?: string }) {
  if (completed) return <span className="font-semibold text-foreground">O</span>;
  if (onClick) return <button type="button" aria-label={label} className="cursor-pointer text-left font-semibold text-destructive" style={{ color: "#dc2626" }} onClick={onClick}>X</button>;
  return <span className="font-semibold text-destructive" style={{ color: "#dc2626" }}>X</span>;
}

type CompletionDialogState = {
  employeeId: string;
  employeeName: string;
  educationType: EducationType;
  workDate: string;
  resourceId?: string;
  status: "confirm" | "saving" | "success";
  error: string;
};

type EducationReminderExecutionResult = {
  notifiedEmployeeIds: string[];
  unregisteredCount: number;
  failedEmployees: { employeeId: string }[];
};

function educationDisplayLabel(type: EducationType) {
  return type === "monthly" ? "월별" : type === "other" ? "연간" : educationTypeLabels[type];
}

export default function EducationAttendancePage({ mode }: { mode: EducationAttendanceMode }) {
  const isDaily = mode === "daily";
  const [name, setName] = useState("");
  const [date, setDate] = useState(currentKstDate);
  const [yearMonth, setYearMonth] = useState(currentKstYearMonth);
  const [dailyRows, setDailyRows] = useState<DailyEducationAttendanceRow[]>([]);
  const [resourceCounts, setResourceCounts] = useState<EducationResourceCounts>({ daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 });
  const [monthlyRows, setMonthlyRows] = useState<MonthlyEducationSummaryRow[]>([]);
  const [detailRows, setDetailRows] = useState<MonthlyEducationDetailRow[]>([]);
  const [dailySubjects, setDailySubjects] = useState<{ id: string; title: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isRunningReminder, setIsRunningReminder] = useState(false);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [reminderConfirmOpen, setReminderConfirmOpen] = useState(false);
  const [runResult, setRunResult] = useState<EducationReminderExecutionResult | null>(null);
  const [runError, setRunError] = useState("");
  const [completionDialog, setCompletionDialog] = useState<CompletionDialogState | null>(null);
  const requestIdRef = useRef(0);

  const loadRows = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams(isDaily ? { view: "daily", date } : { view: "monthly", yearMonth });
      const response = await fetch(`/api/manager/safety-education?${params.toString()}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "교육이수 자료를 불러오지 못했습니다.");
      if (requestId !== requestIdRef.current) return;
      if (isDaily) {
        setDailyRows(payload.rows ?? []);
        setResourceCounts(payload.resourceCounts ?? { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 });
      } else {
        setResourceCounts(payload.resourceCounts ?? { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 });
        setMonthlyRows(payload.summaryRows ?? []);
        setDetailRows(payload.detailRows ?? []);
        setDailySubjects(payload.dailySubjects ?? []);
      }
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      setDailyRows([]);
      setMonthlyRows([]);
      setDetailRows([]);
      setError(loadError instanceof Error ? loadError.message : "교육이수 자료를 불러오지 못했습니다.");
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [date, isDaily, yearMonth]);

  useEffect(() => {
    void loadRows();
    return () => { requestIdRef.current += 1; };
  }, [loadRows]);

  const employeeNameOptions = useMemo(() => {
    const employeeNames = isDaily
      ? dailyRows.map((row) => row.employeeName)
      : [...monthlyRows.map((row) => row.employeeName), ...detailRows.map((row) => row.employeeName)];
    return Array.from(new Set(employeeNames)).sort((left, right) => left.localeCompare(right, "ko-KR"));
  }, [dailyRows, detailRows, isDaily, monthlyRows]);

  const filteredDailyRows = useMemo(() => {
    const normalizedName = name.trim().toLocaleLowerCase("ko-KR");
    return dailyRows.filter((row) => row.employeeName.toLocaleLowerCase("ko-KR").includes(normalizedName));
  }, [dailyRows, name]);
  const filteredMonthlyRows = useMemo(() => {
    const normalizedName = name.trim().toLocaleLowerCase("ko-KR");
    return monthlyRows.filter((row) => row.employeeName.toLocaleLowerCase("ko-KR").includes(normalizedName));
  }, [monthlyRows, name]);
  const filteredDetailRows = useMemo(() => {
    const normalizedName = name.trim().toLocaleLowerCase("ko-KR");
    return detailRows.filter((row) => row.employeeName.toLocaleLowerCase("ko-KR").includes(normalizedName));
  }, [detailRows, name]);
  const monthlyCompletionRate = useMemo(() =>
    calculateMonthlyEducationSummary(filteredMonthlyRows, filteredDetailRows, resourceCounts),
  [filteredDetailRows, filteredMonthlyRows, resourceCounts]);

  const runEducationReminders = async () => {
    setRunDialogOpen(true);
    setRunResult(null);
    setRunError("");
    if (isDaily && date !== currentKstDate()) {
      setRunError("근무일을 오늘로 조회한 후 교육알림 처리해주세요.");
      return;
    }
    setIsRunningReminder(true);

    try {
      const response = await fetch("/api/education/reminders/send", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isDaily
          ? { workDate: date, employeeIds: filteredDailyRows.map((row) => row.employeeId) }
          : { yearMonth, employeeIds: filteredMonthlyRows
            .filter((row) => countMissingPeriodicEducation(row, resourceCounts) > 0)
            .map((row) => row.employeeId) }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(payload?.error ?? "교육알림 전송에 실패했습니다.");
      }

      setRunResult(payload as EducationReminderExecutionResult);
    } catch (runError) {
      setRunError(runError instanceof Error ? runError.message : "교육알림 실행 결과를 확인하지 못했습니다.");
    } finally {
      setIsRunningReminder(false);
    }
  };

  const closeRunDialog = (open: boolean) => {
    if (isRunningReminder && !open) return;
    setRunDialogOpen(open);
  };

  const openCompletionDialog = (
    employeeId: string,
    employeeName: string,
    educationType: EducationType,
    workDate = `${yearMonth}-01`,
    resourceId?: string,
  ) => {
    if (isDaily || !/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate) || workDate.slice(0, 7) !== yearMonth) return;
    setCompletionDialog({
      employeeId,
      employeeName,
      educationType,
      workDate,
      resourceId,
      status: "confirm",
      error: "",
    });
  };

  const completeEducation = async () => {
    if (!completionDialog || completionDialog.status !== "confirm") return;
    const selected = completionDialog;
    setCompletionDialog({ ...selected, status: "saving", error: "" });
    try {
      const response = await fetch("/api/manager/safety-education/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selected.employeeId,
          educationType: selected.educationType,
          yearMonth,
          workDate: selected.workDate,
          ...(selected.resourceId ? { resourceId: selected.resourceId } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "교육이수 처리에 실패했습니다.");
      setCompletionDialog((current) => current ? { ...current, status: "success", error: "" } : current);
    } catch (saveError) {
      setCompletionDialog((current) => current ? {
        ...current,
        status: "confirm",
        error: saveError instanceof Error ? saveError.message : "교육이수 처리에 실패했습니다.",
      } : current);
    }
  };

  const closeCompletionDialogAndShowResult = () => {
    const selected = completionDialog;
    if (!selected || selected.status !== "success") return;

    if (selected.educationType === "daily") {
      void loadRows();
    } else {
      setMonthlyRows((current) => current.map((row) => {
        if (row.employeeId !== selected.employeeId) return row;
        return { ...row, [selected.educationType]: resourceCounts[selected.educationType] };
      }));
    }
    setCompletionDialog(null);
  };

  const title = isDaily ? "일일교육이수" : "월별교육이수";
  const today = currentKstDate();

  return (
    <section className="space-y-[1.5rem]">
      <header>
        <div className="space-y-3">
          <h1 className="text-[1.75rem] leading-[1.2]">{title}</h1>
        </div>
      </header>

      <section
        aria-label={`${title} 조회`}
        className="manager-section rounded-xl border border-border/50 bg-muted/40"
      >
        <div className={`grid gap-4 md:items-end ${isDaily ? "md:grid-cols-[minmax(0,1fr)_12rem_auto]" : "md:grid-cols-[minmax(0,1fr)_12rem_auto_auto]"}`}>
          <div className="min-w-0 flex flex-col gap-2">
            <label className="ml-1 block text-[0.875rem] font-semibold text-muted-foreground" htmlFor={`${mode}-education-name`}>
              이름
            </label>
            <Input
              className="block w-full"
              id={`${mode}-education-name`}
              list={`${mode}-education-name-options`}
              placeholder="이름을 입력하세요."
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <datalist id={`${mode}-education-name-options`}>
              {employeeNameOptions.map((employeeName) => <option key={employeeName} value={employeeName} />)}
            </datalist>
          </div>
          <div className="min-w-0 flex flex-col gap-2">
            <label className="ml-1 block text-[0.875rem] font-semibold text-muted-foreground" htmlFor={`${mode}-education-period`}>
              {isDaily ? "근무일" : "조회년월"}
            </label>
            <Input
              className="block w-full"
              id={`${mode}-education-period`}
              type={isDaily ? "date" : "month"}
              value={isDaily ? date : yearMonth}
              onChange={(event) => isDaily ? setDate(event.target.value) : setYearMonth(event.target.value)}
            />
          </div>
          {!isDaily ? (
            <div aria-live="polite" className="min-w-0 flex flex-col gap-2 text-right md:justify-self-end">
              <span className="ml-1 block text-[0.875rem] font-semibold text-muted-foreground">이수율</span>
              <p className="flex h-9 items-center justify-end whitespace-nowrap font-semibold">
                {monthlyCompletionRate.completed}/{monthlyCompletionRate.total} {monthlyCompletionRate.percent}%
              </p>
            </div>
          ) : null}
          <div className="flex items-center justify-end">
              <Button className="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50 w-full text-center md:w-auto gap-2" type="button" disabled={isRunningReminder || loading || Boolean(error)} onClick={() => setReminderConfirmOpen(true)}>
                <span>{isRunningReminder ? "실행 중…" : "교육알림"}</span>
              </Button>
          </div>
        </div>
      </section>

      {isDaily ? (
        <EducationAttendanceTable
          ariaLabel="일일교육이수 목록"
          count={filteredDailyRows.length}
          loading={loading}
          error={error}
          emptyMessage="조회 결과에 해당하는 근무자가 없습니다."
          headers={["이름", "출근일", ...educationTypes.map(educationDisplayLabel)]}
        >
          {filteredDailyRows.map((row) => (
            <TableRow key={row.employeeId} className="hover:bg-muted/40 transition-colors">
              <TableCell data-label="이름" className="font-semibold">{employeeSummary(row)}</TableCell>
              <TableCell data-label="출근일" className={`whitespace-nowrap ${row.workDate && row.workDate !== today ? "text-yellow-500" : "text-muted-foreground"}`}>
                {row.workDate || "-"}
              </TableCell>
              {educationTypes.map((type) => <TableCell key={type} data-label={educationDisplayLabel(type)}>
                {resourceCounts[type] === 0 ? "-" : <SummaryMark completed={row[type] > 0} />}
              </TableCell>)}
            </TableRow>
          ))}
        </EducationAttendanceTable>
      ) : (
        <>
          <EducationAttendanceTable
            ariaLabel="월별교육이수 현황"
            count={filteredMonthlyRows.length}
            loading={loading}
            error={error}
            emptyMessage="조회 결과에 해당하는 근무자가 없습니다."
            headers={["이름", ...educationTypes.map(educationDisplayLabel)]}
          >
            {filteredMonthlyRows.map((row) => (
              <TableRow key={row.employeeId} className="hover:bg-muted/40 transition-colors">
                <TableCell data-label="이름" className="font-semibold">{row.employeeName}</TableCell>
                <TableCell data-label="일일">{(() => {
                  const subjects = detailRows.filter((detail) => detail.employeeId === row.employeeId).flatMap((detail) => detail.subjects);
                  const total = subjects.filter((subject) => subject.isCompleted !== null).length;
                  const completed = subjects.filter((subject) => subject.isCompleted === true).length;
                  return <span className={completed < total ? "font-semibold text-destructive" : "font-semibold text-muted-foreground"} style={completed < total ? { color: "#dc2626" } : undefined}>{total === 0 ? "-" : `${completed}/${total}`}</span>;
                })()}</TableCell>
                {monthlyEducationTypes.map((type) => <TableCell key={type} data-label={educationDisplayLabel(type)}>
                  {resourceCounts[type] === 0 ? "-" : <SummaryMark completed={row[type] >= resourceCounts[type]}
                    label={`${row.employeeName} 근무자 ${educationDisplayLabel(type)} 교육 미이수 처리`}
                    onClick={() => openCompletionDialog(row.employeeId, row.employeeName, type)} />}
                </TableCell>)}
              </TableRow>
            ))}
          </EducationAttendanceTable>
          <EducationAttendanceTable
            ariaLabel="월별 일일교육이수 기록"
            count={filteredDetailRows.length}
            loading={loading}
            error={error}
            emptyMessage="조회년월에 등록된 교육이수 자료가 없습니다."
            headers={["이름", "근무일", ...dailySubjects.map((subject) => subject.title)]}
          >
            {filteredDetailRows.map((row, index) => {
              const previous = filteredDetailRows[index - 1];
              const showName = !previous || previous.employeeId !== row.employeeId;
              return (
                <TableRow key={`${row.employeeId}:${row.workDate}`} className="hover:bg-muted/40 transition-colors">
                  <TableCell data-label="이름" className="font-semibold">{showName ? row.employeeName : "-"}</TableCell>
                  <TableCell data-label="근무일" className="whitespace-nowrap text-muted-foreground">{row.workDate}</TableCell>
                  {dailySubjects.map((subject) => {
                    const result = row.subjects.find((item) => item.resourceId === subject.id);
                    return <TableCell key={subject.id} data-label={subject.title} className="whitespace-nowrap">{result?.isCompleted == null ? "-" : <Mark completed={result.isCompleted}
                      completedLabel={formatDailyCompletion(result.completedAt ?? null, row.workDate)}
                      onClick={() => openCompletionDialog(row.employeeId, row.employeeName, "daily", row.workDate, subject.id)}
                      label={`${row.employeeName} 근무자 ${subject.title} 미이수 처리 (${row.workDate})`} />}</TableCell>;
                  })}
                </TableRow>
              );
            })}
          </EducationAttendanceTable>
        </>
      )}

      <ConfirmModal
        isOpen={reminderConfirmOpen}
        onClose={() => setReminderConfirmOpen(false)}
        onConfirm={() => {
          setReminderConfirmOpen(false);
          void runEducationReminders();
        }}
        title={isDaily ? "현재 조회된 직원중 미이수자에게 교육이수 알림을 보낼까요?" : "현재 조회된 직원 중 월별·분기·반기·연간 교육 미이수자에게 교육알림을 보낼까요?"}
      />

      <Dialog open={runDialogOpen} onOpenChange={closeRunDialog}>
        <DialogContent className="dark:text-white" {...(!isRunningReminder && !runError ? { "aria-describedby": undefined } : {})}>
          <DialogHeader>
            <DialogTitle>
              {isRunningReminder ? "교육알림 전송 중" : runError ? "교육알림 전송 실패" : "교육알림 전송 결과"}
            </DialogTitle>
            {isRunningReminder || runError ? (
              <DialogDescription>
                {isRunningReminder ? "조회 목록의 미이수 직원에게 교육알림을 보내고 있습니다."
                  : "교육알림을 보내지 못했습니다."}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {isRunningReminder ? <ManagerLoadingMessage /> : runError ? (
            <p role="alert" className="text-sm text-destructive">{runError}</p>
          ) : runResult ? (
            <div className="space-y-1 text-sm">
              <p>{runResult.notifiedEmployeeIds.length > 0
                ? `교육알림을 ${runResult.notifiedEmployeeIds.length}명에게 전송했습니다.`
                : "전송된 교육알림이 없습니다."}</p>
              {runResult.unregisteredCount > 0 && <p>알림 미등록 {runResult.unregisteredCount}명</p>}
              {runResult.failedEmployees.length > 0 && <p>전송 실패 {runResult.failedEmployees.length}명</p>}
            </div>
          ) : null}
          {!isRunningReminder ? (
            <DialogFooter>
              <Button type="button" onClick={() => setRunDialogOpen(false)}>확인</Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={completionDialog !== null}
        onOpenChange={(open) => {
          if (open) return;
          if (completionDialog?.status === "confirm") setCompletionDialog(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(event) => {
            if (completionDialog?.status !== "confirm") event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (completionDialog?.status !== "confirm") event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {completionDialog?.status === "success"
                ? "처리되었습니다."
                : `${completionDialog?.employeeName ?? ""} 근무자의 ${completionDialog ? educationDisplayLabel(completionDialog.educationType) : ""} 교육을 이수처리할까요?`}
            </DialogTitle>
            {completionDialog?.status === "confirm" ? (
              <DialogDescription>
                이수일자는 {completionDialog.educationType === "daily" ? `근무일(${completionDialog.workDate})` : completionDialog.workDate} 입니다.
              </DialogDescription>
            ) : completionDialog?.status === "saving" ? (
              <DialogDescription asChild>
                <div aria-live="polite" className="flex items-center gap-2" role="status">
                  <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                  <span>처리중입니다...</span>
                </div>
              </DialogDescription>
            ) : completionDialog?.status === "success" ? (
              <DialogDescription>교육이수 처리가 완료되었습니다.</DialogDescription>
            ) : null}
          </DialogHeader>
          {completionDialog?.error ? <p className="text-sm text-destructive" role="alert">{completionDialog.error}</p> : null}
          {completionDialog?.status === "confirm" ? (
            <DialogFooter>
              <Button onClick={() => void completeEducation()} type="button">이수처리</Button>
              <Button onClick={() => setCompletionDialog(null)} type="button" variant="outline">취소</Button>
            </DialogFooter>
          ) : completionDialog?.status === "success" ? (
            <DialogFooter>
              <Button onClick={closeCompletionDialogAndShowResult} type="button">확인</Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function EducationAttendanceTable({
  ariaLabel,
  count,
  loading,
  error,
  emptyMessage,
  headers,
  children,
}: {
  ariaLabel: string;
  count: number;
  loading: boolean;
  error: string;
  emptyMessage: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <section aria-label={ariaLabel} className="manager-section rounded-xl border border-border/50 bg-muted/40">
      <div className="mb-4 flex flex-wrap items-center justify-end gap-3 text-[0.875rem] font-normal text-muted-foreground">
        <ListResults count={count} disabled={loading || Boolean(error)} />
      </div>
      {loading ? (
        <ManagerLoadingMessage />
      ) : error ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p>
      ) : (
        <div className="min-w-0 overflow-x-auto overflow-y-hidden rounded-lg border border-border bg-background">
          <Table className="w-full">
            <TableHeader>
              <TableRow>{headers.map((header) => <TableHead key={header} className="text-left">{header}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {count === 0 ? (
                <TableRow>
                  <TableCell data-responsive-empty colSpan={headers.length} className="p-8 text-center text-muted-foreground italic">
                    {emptyMessage}
                  </TableCell>
                </TableRow>
              ) : children}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
