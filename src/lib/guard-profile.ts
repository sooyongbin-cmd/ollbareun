import { getSupabaseAdmin } from "./supabase-admin";

export type GuardProfileScheduleInput = {
  id: string;
  employee_id: string;
  worksite_id: string;
  start_date: string;
  end_date: string;
  in_time?: string | null;
  out_time?: number | null;
};

export type GuardProfileWorksiteInput = {
  id: string;
  name: string;
};

export type GuardProfileAttendanceInput = {
  employee_id: string;
  work_date: string;
  intime?: string | null;
  work_intime: string | null;
  work_outtime: string | null;
};

export type GuardProfileScheduledAttendanceInput = {
  work_assignment_id: string;
  work_date: string;
  intime: string | null;
  outtime: string | null;
  intime_status?: string | null;
};

export type GuardProfilePlannedAttendanceRow = {
  assignmentId: string;
  workDate: string;
  inTime: string | null;
  outTime: string | null;
  isLeave: boolean;
};

export type GuardProfileScheduleRow = {
  id: string;
  period: string;
  worksiteName: string;
};

export type GuardProfileMonthlyAttendanceRow = {
  yearMonth: string;
  attendanceDays: number;
  workHoursTotal: string;
};

export type GuardProfileAttendanceDetail = {
  workDate: string;
  status: "정상 출근" | "지각 출근" | "출근 중";
  timeRange: string;
};

export type GuardProfileAbsenceDetail = {
  workDate: string;
  reason: "결근" | "휴가";
};

export type GuardProfile = {
  schedules: GuardProfileScheduleRow[];
  plannedAttendance: GuardProfilePlannedAttendanceRow[];
  monthlyAttendance: GuardProfileMonthlyAttendanceRow[];
  attendanceDetails: GuardProfileAttendanceDetail[];
  absenceDetails: GuardProfileAbsenceDetail[];
};

function throwIfError(error: { message?: string } | null | undefined) {
  if (error) {
    throw new Error(error.message ?? "개인프로필을 불러오지 못했습니다.");
  }
}

function requireEmployeeId(value: unknown) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("경비원 정보가 올바르지 않습니다.");
  }

  return value.trim();
}

const seoulDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function todayDate() {
  return seoulDateFormatter.format(new Date());
}

function startOfCurrentWeek(dateKey: string) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return date.toISOString().slice(0, 10);
}

function endOfCurrentWeek(dateKey: string) {
  const date = new Date(`${startOfCurrentWeek(dateKey)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

function addUtcYears(dateText: string, years: number) {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

export function getRecentOneYearDateRange(today = todayDate()) {
  return {
    startDate: addUtcYears(today, -1),
    endDate: today,
  };
}

function durationMinutes(clockInAt: string | null, clockOutAt: string | null) {
  if (!clockInAt || !clockOutAt) {
    return 0;
  }

  const clockIn = new Date(clockInAt).getTime();
  const clockOut = new Date(clockOutAt).getTime();
  if (!Number.isFinite(clockIn) || !Number.isFinite(clockOut) || clockOut < clockIn) {
    return 0;
  }

  return Math.round((clockOut - clockIn) / 60000);
}

function formatMinutes(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours > 0 && minutes > 0) {
    return `${hours}시간 ${minutes}분`;
  }
  if (hours > 0) {
    return `${hours}시간`;
  }
  return `${minutes}분`;
}

const seoulTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Seoul",
});

function formatSeoulTime(value: string | null) {
  if (!value) {
    return "--:--";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }

  const parts = seoulTimeFormatter.formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "--";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "--";
  return `${hour}:${minute}`;
}

function seoulTimestamp(workDate: string, time: string) {
  const normalizedTime = time.length === 5 ? `${time}:00` : time;
  return new Date(`${workDate}T${normalizedTime}+09:00`).getTime();
}

function getScheduleForDate(schedules: GuardProfileScheduleInput[], workDate: string) {
  return schedules.find(
    (schedule) => schedule.start_date <= workDate && schedule.end_date >= workDate,
  );
}

export function buildGuardProfile(input: {
  employeeId: string;
  today?: string;
  schedules: GuardProfileScheduleInput[];
  worksites: GuardProfileWorksiteInput[];
  attendance: GuardProfileAttendanceInput[];
  scheduledAttendance?: GuardProfileScheduledAttendanceInput[];
}): GuardProfile {
  const { startDate, endDate } = getRecentOneYearDateRange(input.today);
  // Include the Monday-to-Sunday range containing today so the current week's
  // earlier days can be rendered accurately as well.
  const plannedFromDate = startOfCurrentWeek(input.today ?? todayDate());
  const employeeSchedules = input.schedules.filter((schedule) => schedule.employee_id === input.employeeId);
  const employeeAssignmentIds = new Set(employeeSchedules.map((schedule) => schedule.id));
  const worksiteById = new Map(input.worksites.map((worksite) => [worksite.id, worksite.name]));
  const monthlyRows = new Map<string, { attendanceDates: Set<string>; workMinutes: number }>();
  const attendanceForEmployee = input.attendance
    .filter(
      (record) =>
        record.employee_id === input.employeeId &&
        record.work_date >= startDate &&
        record.work_date <= endDate &&
        Boolean(record.work_intime),
    )
    .sort((left, right) => left.work_date.localeCompare(right.work_date));

  attendanceForEmployee.forEach((record) => {
      const yearMonth = record.work_date.slice(0, 7);
      const monthlyRow = monthlyRows.get(yearMonth) ?? { attendanceDates: new Set<string>(), workMinutes: 0 };
      monthlyRow.attendanceDates.add(record.work_date);
      monthlyRow.workMinutes += durationMinutes(record.work_intime, record.work_outtime);
      monthlyRows.set(yearMonth, monthlyRow);
  });

  const attendanceDetails = attendanceForEmployee.map((record) => {
    const schedule = getScheduleForDate(employeeSchedules, record.work_date);
    const expectedInTime = schedule?.in_time;
    const actualInTimestamp = record.work_intime ? new Date(record.work_intime).getTime() : Number.NaN;
    const expectedInTimestamp = record.intime
      ? new Date(record.intime).getTime()
      : expectedInTime ? seoulTimestamp(record.work_date, expectedInTime) : Number.NaN;
    const isLate = Number.isFinite(actualInTimestamp) && Number.isFinite(expectedInTimestamp)
      ? actualInTimestamp > expectedInTimestamp
      : false;
    const clockIn = formatSeoulTime(record.work_intime);
    const clockOut = record.work_outtime ? formatSeoulTime(record.work_outtime) : "진행 중";

    return {
      workDate: record.work_date,
      status: record.work_outtime ? (isLate ? "지각 출근" : "정상 출근") : "출근 중",
      timeRange: `(${clockIn}~${clockOut})`,
    } as GuardProfileAttendanceDetail;
  });

  const actualAttendanceDates = new Set(attendanceForEmployee.map((record) => record.work_date));
  const absenceDetails = [
    ...(input.scheduledAttendance ?? [])
      .filter(
        (scheduled) =>
          employeeAssignmentIds.has(scheduled.work_assignment_id) &&
          scheduled.work_date >= startDate &&
          scheduled.work_date <= endDate &&
          scheduled.intime_status === "3",
      )
      .map((scheduled) => ({ workDate: scheduled.work_date, reason: "휴가" as const })),
    ...(input.scheduledAttendance ?? [])
      .filter(
        (scheduled) =>
          employeeAssignmentIds.has(scheduled.work_assignment_id) &&
          scheduled.work_date >= startDate &&
          scheduled.work_date <= (input.today ?? endDate) &&
          Boolean(scheduled.intime) &&
          scheduled.intime_status !== "3" &&
          !actualAttendanceDates.has(scheduled.work_date),
      )
      .map((scheduled) => ({ workDate: scheduled.work_date, reason: "결근" as const })),
  ].sort((left, right) => left.workDate.localeCompare(right.workDate));

  const seenAbsenceDates = new Set<string>();
  const uniqueAbsenceDetails = absenceDetails.filter((detail) => {
    if (seenAbsenceDates.has(detail.workDate)) return false;
    seenAbsenceDates.add(detail.workDate);
    return true;
  });

  // A month with only a scheduled absence still needs to be selectable so the
  // profile can show its absence total instead of hiding that month entirely.
  uniqueAbsenceDetails.forEach((detail) => {
    if (!monthlyRows.has(detail.workDate.slice(0, 7))) {
      monthlyRows.set(detail.workDate.slice(0, 7), { attendanceDates: new Set<string>(), workMinutes: 0 });
    }
  });

  return {
    schedules: employeeSchedules
      .sort((left, right) => left.start_date.localeCompare(right.start_date) || left.end_date.localeCompare(right.end_date))
      .map((schedule) => ({
        id: schedule.id,
        period: `${schedule.start_date} ~ ${schedule.end_date}`,
        worksiteName: worksiteById.get(schedule.worksite_id) ?? "근무지 없음",
      })),
    plannedAttendance: (input.scheduledAttendance ?? [])
      .filter(
        (scheduled) =>
          employeeAssignmentIds.has(scheduled.work_assignment_id) &&
          scheduled.work_date >= plannedFromDate,
      )
      .sort(
        (left, right) =>
          left.work_date.localeCompare(right.work_date) ||
          left.work_assignment_id.localeCompare(right.work_assignment_id),
      )
      .map((scheduled) => ({
        assignmentId: scheduled.work_assignment_id,
        workDate: scheduled.work_date,
        inTime: scheduled.intime,
        outTime: scheduled.outtime,
        isLeave: scheduled.intime_status === "3",
      })),
    monthlyAttendance: [...monthlyRows.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([yearMonth, row]) => ({
        yearMonth,
        attendanceDays: row.attendanceDates.size,
        workHoursTotal: formatMinutes(row.workMinutes),
      })),
    attendanceDetails,
    absenceDetails: uniqueAbsenceDetails,
  };
}

type GuardProfileScheduleWithWorksite = GuardProfileScheduleInput & {
  worksite: GuardProfileWorksiteInput | null;
};

type GuardProfileScheduleRecord = {
  employee_id: string;
  worksite_id: string;
  work_date: string;
  intime: string | null;
  outtime: string | null;
  intime_status: string | null;
};

type GuardProfileHistoricalRecord = GuardProfileScheduleRecord & GuardProfileAttendanceInput;

const actualColumns = "employee_id,work_date,intime,work_intime,work_outtime";
const plannedColumns = "employee_id,worksite_id,work_date,intime,outtime,intime_status";
const historicalColumns = "employee_id,work_date,intime,work_intime,work_outtime,worksite_id,outtime,intime_status";
const futurePageSize = 1000;

async function loadFutureScheduleRecords(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  employeeId: string,
  today: string,
  scheduleEndDate: string,
  compactAssignments?: GuardProfileScheduleWithWorksite[],
) {
  const records: GuardProfileScheduleRecord[] = [];
  const pageSize = compactAssignments ? 64 : futurePageSize;
  const visibleWeeks = new Set([startOfCurrentWeek(today)]);
  // work_record has a unique (employee_id, work_date) key, so the date
  // cursor is stable and preserves long-running / sparse future assignments.
  let afterDate = today;
  while (afterDate < scheduleEndDate) {
    const { data, error } = await supabase
      .from("work_record")
      .select(plannedColumns)
      .eq("employee_id", employeeId)
      .gt("work_date", afterDate)
      .lte("work_date", scheduleEndDate)
      .order("work_date", { ascending: true })
      .limit(pageSize);
    if (error) return { data: [], error };
    const page = (data ?? []) as GuardProfileScheduleRecord[];
    if (compactAssignments) {
      // The worker UI offers the current week and at most three additional
      // actual planned weeks. Skip empty weeks; keep all days in each option.
      for (const record of page) {
        if (!compactAssignments.some((a) => a.employee_id === record.employee_id
          && a.worksite_id === record.worksite_id
          && a.start_date <= record.work_date && a.end_date >= record.work_date)) continue;
        const week = startOfCurrentWeek(record.work_date);
        if (!visibleWeeks.has(week)) {
          if (visibleWeeks.size === 4) return { data: records, error: null };
          visibleWeeks.add(week);
        }
        records.push(record);
      }
    } else {
      records.push(...page);
    }
    if (page.length < pageSize) break;
    afterDate = page[page.length - 1].work_date;
  }
  return { data: records, error: null };
}

export async function loadGuardProfile(employeeIdInput: unknown, options: { compactWeeks?: boolean } = {}) {
  const employeeId = requireEmployeeId(employeeIdInput);
  const today = todayDate();
  const { startDate, endDate } = getRecentOneYearDateRange(today);
  const supabase = getSupabaseAdmin();

  // Fetch just the assigned worksites via their FK. Historical attendance
  // and planned attendance share the same work_record rows, so read them
  // once, in parallel with assignments.
  const [schedulesResult, historicalResult] = await Promise.all([
    supabase
      .from("work_assignments")
      .select("id,employee_id,worksite_id,start_date,end_date,in_time,out_time,worksite:worksites!work_assignments_worksite_id_fkey(id,name)")
      .eq("employee_id", employeeId)
      .order("start_date", { ascending: true }),
    supabase
      .from("work_record")
      .select(historicalColumns)
      .eq("employee_id", employeeId)
      .gte("work_date", startDate)
      .lte("work_date", endDate)
      .order("work_date", { ascending: true }),
  ]);

  throwIfError(schedulesResult.error);
  const scheduleInputs = (schedulesResult.data ?? []) as unknown as GuardProfileScheduleWithWorksite[];
  const worksites = scheduleInputs.flatMap((schedule) => schedule.worksite ? [schedule.worksite] : []);
  const scheduleEndDate = scheduleInputs.reduce(
    (latestDate, schedule) => schedule.end_date > latestDate ? schedule.end_date : latestDate,
    endOfCurrentWeek(today),
  );

  // Keep compatibility with older deployments where scheduled fields
  // have not been backfilled. A failure of optional scheduled data must
  // not suppress otherwise valid actual attendance.
  let attendance: GuardProfileAttendanceInput[];
  let scheduleRecords: GuardProfileScheduleRecord[] = [];
  if (historicalResult.error) {
    const fallback = await supabase
      .from("work_record")
      .select(actualColumns)
      .eq("employee_id", employeeId)
      .gte("work_date", startDate)
      .lte("work_date", endDate)
      .order("work_date", { ascending: true });
    throwIfError(fallback.error);
    attendance = (fallback.data ?? []) as GuardProfileAttendanceInput[];
  } else {
    const historical = (historicalResult.data ?? []) as GuardProfileHistoricalRecord[];
    attendance = historical;
    if (scheduleInputs.length) {
      // Today is already included in historical. Only query strictly
      // future days, rather than fetching the entire year a second time.
      const future = await loadFutureScheduleRecords(supabase, employeeId, today, scheduleEndDate, options.compactWeeks ? scheduleInputs : undefined);
      if (!future.error) scheduleRecords = [...historical, ...future.data];
    }
  }

  const schedulesByWorksite = new Map<string, GuardProfileScheduleWithWorksite[]>();
  for (const schedule of scheduleInputs) {
    const matching = schedulesByWorksite.get(schedule.worksite_id) ?? [];
    matching.push(schedule);
    schedulesByWorksite.set(schedule.worksite_id, matching);
  }
  const scheduledAttendance = scheduleRecords.flatMap((record) => {
    const assignment = schedulesByWorksite.get(record.worksite_id)?.find(
      (candidate) => candidate.employee_id === record.employee_id
        && candidate.start_date <= record.work_date
        && candidate.end_date >= record.work_date,
    );
    return assignment ? [{
      work_assignment_id: assignment.id,
      work_date: record.work_date,
      intime: record.intime,
      outtime: record.outtime,
      intime_status: record.intime_status,
    }] : [];
  });
  return buildGuardProfile({
    employeeId,
    today,
    schedules: scheduleInputs,
    worksites,
    attendance,
    scheduledAttendance,
  });
}
