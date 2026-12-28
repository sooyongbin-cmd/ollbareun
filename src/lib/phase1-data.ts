import { requireBirthdate } from "./employee-birthdate";
import { saveAttendance } from "./attendance";
import { validateScheduleRules, type ScheduleRule } from "./employee-schedule";
import { canClockIn, canClockOut, canClockOutAtWorksite, normalizePhone } from "./phase1";
import { requireGpsInfo, type GpsInfo } from "./gps";
import { type SupabaseClient } from "@supabase/supabase-js";
import { getSupabase } from "./supabase";
import { getSupabaseAdmin } from "./supabase-admin";
import { loadEmployeeRoles } from "./employee-roles";
import { selectGuardWorkSchedule } from "./guard-work-schedule";

export type EmployeeRow = {
  id: string;
  name: string;
  birthdate?: string;
  phone: string;
  phone_normalized: string;
  is_retired: boolean;
  role: string;
  work_style: "0" | "1" | "2";
  in_time: string;
  out_time: number;
  has_weekend: boolean;
  schedule_rules_enabled?: boolean;
  schedule_rules?: ScheduleRule[];
  created_at: string;
};

export type WorksiteRow = {
  id: string;
  name: string;
  address: string;
  gps_info: GpsInfo;
  radius_meters: number;
  created_at: string;
};

export type AssignmentRow = {
  id: string;
  employee_id: string;
  worksite_id: string;
  start_date: string;
  end_date: string;
  in_time?: string | null;
  out_time?: number | null;
  created_at: string;
};

export type AssignmentConflict = {
  id: string;
  employeeId: string;
  employeeName: string;
  startDate: string;
  endDate: string;
};

export class AssignmentOverlapError extends Error {
  readonly conflicts: AssignmentConflict[];
  readonly conflict: AssignmentConflict | null;

  constructor(conflicts: AssignmentConflict[] | AssignmentConflict | null) {
    super("해당 직원의 근무기간이 기존 배정과 겹칩니다.");
    this.name = "AssignmentOverlapError";
    this.conflicts = Array.isArray(conflicts) ? conflicts : conflicts ? [conflicts] : [];
    this.conflict = this.conflicts[0] ?? null;
  }
}

export type ScheduledAttendanceRow = {
  id: string;
  employee_id: string;
  worksite_id: string;
  work_date: string;
  intime: string | null;
  outtime: string | null;
  work_intime: string | null;
  work_outtime: string | null;
  intime_status?: "0" | "1" | "2" | "3";
};

export type AssignmentListRow = AssignmentRow & {
  employee_name: string;
  employee_role: EmployeeRow["role"] | null;
  employee_work_style: EmployeeRow["work_style"] | null;
  worksite_name: string;
};

export type EmployeeAssignmentInfo = Pick<AssignmentRow, "id" | "employee_id" | "worksite_id" | "start_date" | "end_date"> & {
  worksite_name: string;
};

export type AttendanceRow = {
  id: string;
  employee_id: string;
  worksite_id: string;
  work_date: string;
  intime: string | null;
  outtime: string | null;
  work_intime: string | null;
  work_outtime: string | null;
  intime_status: "0" | "1" | "2";
  outtime_status: "0" | "1" | "2";
  created_at: string;
  updated_at: string;
};

export function todayDate() {
  const now = new Date();
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function requireString(value: unknown, label: string) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label}을 입력하세요.`);
  }

  return value.trim();
}

function requireNumber(value: unknown, label: string) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }

  return number;
}

function requireDate(value: unknown, label: string) {
  const date = requireString(value, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }

  return date;
}

function requireDateRange(input: { startDate?: unknown; endDate?: unknown }) {
  const start_date =
    typeof input.startDate === "string" && input.startDate ? requireDate(input.startDate, "시작일") : todayDate();
  const end_date =
    typeof input.endDate === "string" && input.endDate ? requireDate(input.endDate, "종료일") : start_date;

  if (start_date > end_date) {
    throw new Error("종료일은 시작일보다 빠를 수 없습니다.");
  }

  return { start_date, end_date };
}

function throwIfError(error: { message: string } | null) {
  if (error) {
    throw new Error(error.message);
  }
}

async function findAssignmentConflicts(employeeId: string, startDate: string, endDate: string) {
  const supabase = getSupabaseAdmin();
  const { data: assignments, error: assignmentError } = await supabase
    .from("work_assignments")
    .select("id,employee_id,start_date,end_date")
    .eq("employee_id", employeeId)
    .lte("start_date", endDate)
    .gte("end_date", startDate)
    .order("start_date", { ascending: true });

  throwIfError(assignmentError);
  if (!assignments?.length) return [];

  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select("name")
    .eq("id", employeeId)
    .maybeSingle();
  throwIfError(employeeError);

  return assignments.map((assignment) => ({
    id: assignment.id,
    employeeId,
    employeeName: employee?.name ?? "근무자",
    startDate: assignment.start_date,
    endDate: assignment.end_date,
  } satisfies AssignmentConflict));
}

export async function loadBootstrap() {
  // This endpoint is manager-only. Use the server-side privileged client after
  // the route has verified the manager session, because the legacy data client
  // does not carry the Supabase auth cookies in a Route Handler.
  const supabase = getSupabaseAdmin();
  const [employeesResult, worksitesResult, assignmentsResult, attendanceResult, inspectionSitesResult] =
    await Promise.all([
      supabase.from("employees").select("*,schedule_rules:employee_schedule_rules(day_type,is_working_day,in_time,out_time)").order("created_at", { ascending: false }),
      supabase.from("worksites").select("*").order("created_at", { ascending: false }),
      supabase
        .from("work_assignments")
        .select("*")
        .lte("start_date", todayDate())
        .gte("end_date", todayDate())
        .order("created_at", { ascending: false }),
      supabase
        .from("work_record")
        .select("*")
        .eq("work_date", todayDate())
        .order("created_at", { ascending: false }),
      supabase.from("inspection_sites").select("worksite_id"),
    ]);

  throwIfError(employeesResult.error);
  throwIfError(worksitesResult.error);
  throwIfError(assignmentsResult.error);
  throwIfError(attendanceResult.error);
  throwIfError(inspectionSitesResult.error);

  const employees = employeesResult.data ?? [];
  const attendance = attendanceResult.data ?? [];
  const inspectionSiteCounts = (inspectionSitesResult.data ?? []).reduce<Record<string, number>>((counts, site) => {
    counts[site.worksite_id] = (counts[site.worksite_id] ?? 0) + 1;
    return counts;
  }, {});

  return {
    employees,
    worksites: worksitesResult.data ?? [],
    inspectionSiteCounts,
    assignments: assignmentsResult.data ?? [],
    attendance,
    summary: {
      totalEmployees: employees.filter((employee) => !employee.is_retired).length,
      currentlyClockedIn: attendance.filter(
        (record) => record.work_intime && !record.work_outtime,
      ).length,
    },
  };
}

function validateEmployeeSchedule(input: { work_style?: unknown; in_time?: unknown; out_time?: unknown }) {
  const schedule: { work_style?: string; in_time?: string; out_time?: number } = {};
  let workStyle = input.work_style;
  if (input.work_style !== undefined) {
    if (input.work_style !== "0" && input.work_style !== "1" && input.work_style !== "2") throw new Error("올바르지 않은 근무형태입니다.");
    schedule.work_style = input.work_style;
    workStyle = input.work_style;
  }
  for (const key of ["in_time", "out_time"] as const) {
    const value = input[key];
    if (value !== undefined) {
      const isOver24OutTime = key === "out_time" && workStyle !== "0" && typeof value === "string" && /^([2-4]\d):[0-5]\d$/.test(value);
      if (typeof value !== "string" || (!isOver24OutTime && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value))) {
        throw new Error(key === "in_time" ? "출근시간을 올바르게 입력하세요." : "퇴근시간을 올바르게 입력하세요.");
      }
      if (key === "in_time") schedule.in_time = value;
      else schedule.out_time = Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    }
  }
  return schedule;
}

export async function createEmployee(
  input: { name: unknown; birthdate?: unknown; phone: unknown; role?: unknown; work_style?: unknown; in_time?: unknown; out_time?: unknown; has_weekend?: unknown; schedule_rules?: unknown },
  supabase: SupabaseClient = getSupabase(),
) {
  const name = requireString(input.name, "직원이름");
  const birthdate = input.birthdate === undefined ? undefined : requireBirthdate(input.birthdate);
  const phone = requireString(input.phone, "연락처");
  const phone_normalized = normalizePhone(phone);
  const schedule = validateEmployeeSchedule(input);
  const employeeRoles = await loadEmployeeRoles(supabase);
  const role = input.role ? requireString(input.role, "직군") : employeeRoles[0];
  if (!employeeRoles.includes(role)) throw new Error("등록되지 않은 직군입니다.");

  const { data: existingEmployees, error: existingEmployeesError } = await supabase
    .from("employees")
    .select("name, phone_normalized")
    .eq("is_retired", false);
  throwIfError(existingEmployeesError);

  if (existingEmployees?.some((employee) => employee.phone_normalized === phone_normalized)) {
    throw new Error("동일한 연락처가 있습니다.");
  }
  if (existingEmployees?.some((employee) => employee.name === name)) {
    throw new Error("동일한 이름의 근무자가 있습니다.");
  }

  const rules = input.schedule_rules === undefined ? undefined : validateScheduleRules(input.schedule_rules, input.work_style);
  const { data, error } = rules !== undefined
    ? await supabase.rpc("save_employee_with_schedule", {
      p_employee: { name, ...(birthdate === undefined ? {} : { birthdate }), phone, phone_normalized, is_retired: false, retired_at: null, role, has_weekend: false, ...schedule },
      p_rules: rules,
    })
    : await supabase.from("employees").upsert(
      { name, ...(birthdate === undefined ? {} : { birthdate }), phone, phone_normalized, is_retired: false, retired_at: null, role, has_weekend: input.has_weekend !== false, ...schedule },
      { onConflict: "name,phone_normalized" },
    ).select("*").single();

  throwIfError(error);
  return data as EmployeeRow;
}

export async function getEmployeeById(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const employeeId = requireString(id, "직원");
  const { data, error } = await supabase.from("employees").select("*,schedule_rules:employee_schedule_rules(day_type,is_working_day,in_time,out_time)").eq("id", employeeId).single();

  throwIfError(error);
  return data as EmployeeRow;
}

export async function listAssignmentsForEmployee(
  employeeIdInput: unknown,
  supabase: SupabaseClient = getSupabase(),
) {
  const employeeId = requireString(employeeIdInput, "직원");
  const [assignmentsResult, worksitesResult] = await Promise.all([
    supabase
      .from("work_assignments")
      .select("id,employee_id,worksite_id,start_date,end_date")
      .eq("employee_id", employeeId)
      .order("start_date", { ascending: false }),
    supabase.from("worksites").select("id,name"),
  ]);

  throwIfError(assignmentsResult.error);
  throwIfError(worksitesResult.error);

  const worksitesById = new Map((worksitesResult.data ?? []).map((worksite) => [worksite.id, worksite.name]));
  return (assignmentsResult.data ?? []).map((assignment) => ({
    ...assignment,
    worksite_name: worksitesById.get(assignment.worksite_id) ?? "근무지 없음",
  })) as EmployeeAssignmentInfo[];
}

export type ExistingAssignmentSummary = Pick<
  AssignmentRow,
  "id" | "worksite_id" | "start_date" | "end_date" | "in_time" | "out_time"
> & {
  worksite_name: string;
  work_style: EmployeeRow["work_style"] | null;
  has_weekend: boolean | null;
  schedule_rules_enabled: boolean | null;
  schedule_rules: ScheduleRule[];
};

export async function listAssignmentsForEmployeeInPeriod(
  employeeIdInput: unknown,
  startDateInput: unknown,
  endDateInput: unknown,
) {
  const employeeId = requireString(employeeIdInput, "근무자");
  const startDate = requireDate(startDateInput, "시작일");
  const endDate = requireDate(endDateInput, "종료일");
  if (startDate > endDate) throw new Error("종료일은 시작일보다 빠를 수 없습니다.");

  const supabase = getSupabaseAdmin();
  const assignmentsResult = await supabase
    .from("work_assignments")
    .select("id,worksite_id,start_date,end_date,work_style,has_weekend,schedule_rules_enabled,in_time,out_time,schedule_rules:assignment_schedule_rules(day_type,is_working_day,in_time,out_time)")
    .eq("employee_id", employeeId)
    .lte("start_date", endDate)
    .gte("end_date", startDate)
    .order("start_date", { ascending: false })
    .order("created_at", { ascending: false });

  throwIfError(assignmentsResult.error);
  const assignments = assignmentsResult.data ?? [];
  const worksiteIds = Array.from(new Set(assignments.map((assignment) => assignment.worksite_id)));
  const worksitesResult = worksiteIds.length
    ? await supabase.from("worksites").select("id,name").in("id", worksiteIds)
    : { data: [], error: null };

  throwIfError(worksitesResult.error);
  const worksitesById = new Map((worksitesResult.data ?? []).map((worksite) => [worksite.id, worksite.name]));

  return assignments.map((assignment) => ({
    ...assignment,
    worksite_name: worksitesById.get(assignment.worksite_id) ?? "근무지 없음",
    schedule_rules: assignment.schedule_rules ?? [],
  })) as ExistingAssignmentSummary[];
}

export async function listAttendanceForEmployeeInPeriod(
  employeeIdInput: unknown,
  startDateInput: unknown,
  endDateInput: unknown,
) {
  const employeeId = requireString(employeeIdInput, "근무자");
  const startDate = requireDate(startDateInput, "시작일");
  const endDate = requireDate(endDateInput, "종료일");
  if (startDate > endDate) throw new Error("종료일은 시작일보다 빠를 수 없습니다.");

  const { data, error } = await getSupabaseAdmin()
    .from("work_record")
    .select("id,employee_id,worksite_id,work_date,intime,outtime,work_intime,work_outtime")
    .eq("employee_id", employeeId)
    .gte("work_date", startDate)
    .lte("work_date", endDate)
    .or("work_intime.not.is.null,work_outtime.not.is.null")
    .order("work_date", { ascending: true });

  throwIfError(error);
  return (data ?? []) as ScheduledAttendanceRow[];
}

export async function updateEmployee(input: {
  id: unknown;
  name: unknown;
  birthdate?: unknown;
  phone: unknown;
  is_retired: unknown;
  retired_at?: unknown;
  role?: unknown;
  work_style?: unknown;
  in_time?: unknown;
  out_time?: unknown;
  has_weekend?: unknown;
  schedule_rules?: unknown;
}, supabase: SupabaseClient = getSupabase()) {
  const id = requireString(input.id, "직원");
  const name = requireString(input.name, "직원이름");
  const birthdate = input.birthdate === undefined ? undefined : requireBirthdate(input.birthdate);
  const phone = requireString(input.phone, "연락처");
  const phone_normalized = normalizePhone(phone);
  const is_retired =
    input.is_retired === true || input.is_retired === "true" || input.is_retired === 1;
  const retired_at = is_retired ? parseRetiredAt(input.retired_at) : null;
  const schedule = validateEmployeeSchedule(input);
  const employeeRoles = await loadEmployeeRoles(supabase);
  const role = input.role ? requireString(input.role, "직군") : employeeRoles[0];
  if (!employeeRoles.includes(role)) throw new Error("등록되지 않은 직군입니다.");
  const { data: currentEmployee, error: currentEmployeeError } = await supabase
    .from("employees")
    .select("id,is_retired,retired_at")
    .eq("id", id)
    .maybeSingle();
  throwIfError(currentEmployeeError);

  const { data: employeesWithPhone, error: employeesWithPhoneError } = await supabase
    .from("employees")
    .select("id")
    .eq("phone_normalized", phone_normalized);
  throwIfError(employeesWithPhoneError);
  if (employeesWithPhone?.some((employee) => employee.id !== id)) {
    throw new Error("동일한 연락처가 있습니다.");
  }

  const rules = input.schedule_rules === undefined ? undefined : validateScheduleRules(input.schedule_rules, input.work_style);
  const values = { name, ...(birthdate === undefined ? {} : { birthdate }), phone, phone_normalized, is_retired, retired_at,
    has_weekend: rules !== undefined ? false : input.has_weekend === true || input.has_weekend === "true" || input.has_weekend === 1,
    role, ...schedule };
  const { data, error } = rules !== undefined
    ? await supabase.rpc("save_employee_with_schedule", { p_employee: { id, ...values }, p_rules: rules })
    : await supabase.from("employees").update(values).eq("id", id).select("*").single();

  throwIfError(error);
  if (is_retired && !currentEmployee?.is_retired) {
    const admin = getSupabaseAdmin();
    const [sessionResult, subscriptionResult] = await Promise.all([
      admin.from("guard_auth_sessions").update({ revoked_at: new Date().toISOString() }).eq("employee_id", id).is("revoked_at", null),
      admin.from("push_subscriptions").delete().eq("employee_id", id),
    ]);
    throwIfError(sessionResult.error);
    throwIfError(subscriptionResult.error);
  }
  return data as EmployeeRow;
}

export async function deleteEmployee(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const employeeId = requireString(id, "직원");
  const { error } = await supabase.from("employees").delete().eq("id", employeeId);
  throwIfError(error);
}

function parseRetiredAt(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("퇴직일을 연월일 형식으로 입력하세요.");
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("올바른 퇴직일을 입력하세요.");
  }
  return `${value}T00:00:00+09:00`;
}

export async function createWorksite(input: {
  name: unknown;
  address: unknown;
  gpsInfo: unknown;
  radiusMeters: unknown;
}, supabase: SupabaseClient = getSupabase()) {
  const name = requireString(input.name, "근무지명");
  const address = requireString(input.address, "근무지주소");
  const gps_info = requireGpsInfo(input.gpsInfo);
  const radius_meters = Math.max(1, Math.round(requireNumber(input.radiusMeters, "반경")));

  const { data, error } = await supabase
    .from("worksites")
    .insert({ name, address, gps_info, radius_meters })
    .select("*")
    .single();

  throwIfError(error);
  return data as WorksiteRow;
}

export async function getWorksiteById(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const worksiteId = requireString(id, "근무지");
  const { data, error } = await supabase.from("worksites").select("*").eq("id", worksiteId).single();

  throwIfError(error);
  return data as WorksiteRow;
}

export async function updateWorksite(input: {
  id: unknown;
  name: unknown;
  address: unknown;
  gpsInfo: unknown;
  radiusMeters: unknown;
}, supabase: SupabaseClient = getSupabase()) {
  const id = requireString(input.id, "근무지");
  const name = requireString(input.name, "근무지명");
  const address = requireString(input.address, "근무지주소");
  const gps_info = requireGpsInfo(input.gpsInfo);
  const radius_meters = Math.max(1, Math.round(requireNumber(input.radiusMeters, "허용반경")));

  const { data, error } = await supabase
    .from("worksites")
    .update({ name, address, gps_info, radius_meters })
    .eq("id", id)
    .select("*")
    .single();

  throwIfError(error);
  return data as WorksiteRow;
}

export async function deleteWorksite(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const worksiteId = requireString(id, "근무지");
  const { data: assignments, error: assignmentError } = await supabase
    .from("work_assignments")
    .select("id")
    .eq("worksite_id", worksiteId)
    .limit(1);

  throwIfError(assignmentError);
  if (assignments?.length) {
    throw new Error("근무지배정 자료가 있어서 삭제할 수 없습니다.");
  }

  const { error } = await supabase.from("worksites").delete().eq("id", worksiteId);

  if (error?.code === "23503" && error.message.includes("work_assignments_worksite_id_fkey")) {
    throw new Error("근무지배정 자료가 있어서 삭제할 수 없습니다.");
  }

  throwIfError(error);
}

export async function createAssignment(input: {
  employeeId: unknown;
  worksiteId: unknown;
  startDate?: unknown;
  endDate?: unknown;
  work_style?: unknown;
  has_weekend?: unknown;
  schedule_rules?: unknown;
  in_time?: unknown;
  out_time?: unknown;
  resolveOverlap?: unknown;
  resolveOverlapConflicts?: unknown;
  resolveOverlapAssignmentId?: unknown;
  resolveOverlapStartDate?: unknown;
  resolveOverlapEndDate?: unknown;
}) {
  const employee_id = requireString(input.employeeId, "직원");
  const worksite_id = requireString(input.worksiteId, "근무지");
  const { start_date, end_date } = requireDateRange(input);
  const has_weekend = input.has_weekend === true || input.has_weekend === "true" || input.has_weekend === 1;
  const resolveOverlap = input.resolveOverlap === true;
  const confirmedConflicts = resolveOverlap
    ? (Array.isArray(input.resolveOverlapConflicts)
      ? input.resolveOverlapConflicts.map((item) => {
        if (!item || typeof item !== "object") throw new Error("기존 배정 확인 정보가 올바르지 않습니다.");
        const conflict = item as Record<string, unknown>;
        return {
          id: requireString(conflict.id, "기존 배정"),
          startDate: requireDate(conflict.startDate, "기존 배정 시작일"),
          endDate: requireDate(conflict.endDate, "기존 배정 종료일"),
        };
      })
      : input.resolveOverlapAssignmentId
        ? [{
          id: requireString(input.resolveOverlapAssignmentId, "기존 배정"),
          startDate: requireDate(input.resolveOverlapStartDate, "기존 배정 시작일"),
          endDate: requireDate(input.resolveOverlapEndDate, "기존 배정 종료일"),
        }]
        : (() => { throw new Error("기존 배정 확인 정보가 올바르지 않습니다."); })())
    : null;

  const schedule = validateEmployeeSchedule({ work_style: input.work_style, in_time: input.in_time, out_time: input.out_time });
  const rules = input.schedule_rules === undefined ? undefined : validateScheduleRules(input.schedule_rules, input.work_style);
  if (rules === undefined && schedule.work_style === "1" && !has_weekend) {
    const [startYear, startMonth, startDay] = start_date.split("-").map(Number);
    const [endYear, endMonth, endDay] = end_date.split("-").map(Number);
    const startTimestamp = Date.UTC(startYear, startMonth - 1, startDay);
    const endTimestamp = Date.UTC(endYear, endMonth - 1, endDay);
    const dayOffset = (endTimestamp - startTimestamp) / 86_400_000;
    if (dayOffset % 2 !== 0) {
      throw new Error(`근무기간의 마지막날(${end_date})에 출근할 수 없습니다. 근무기간 종료일을 조정하세요.`);
    }
  }
  if (rules === undefined && schedule.work_style === "2" && has_weekend) {
    const supabase = getSupabaseAdmin();
    const [year, month, day] = start_date.split("-").map(Number);
    const nextDay = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
    const isWeekend = (date: string) => {
      const [dateYear, dateMonth, dateDay] = date.split("-").map(Number);
      const dayOfWeek = new Date(Date.UTC(dateYear, dateMonth - 1, dateDay)).getUTCDay();
      return dayOfWeek === 0 || dayOfWeek === 6;
    };
    const dates = [...new Set([start_date, nextDay, end_date])];
    const holidayResults = await Promise.all(dates.map((date) => supabase
      .from("public_holidays")
      .select("holiday_date")
      .eq("holiday_date", date)
      .eq("selected", "Y")
      .maybeSingle()));
    holidayResults.forEach((result) => throwIfError(result.error));
    const holidaysByDate = new Map(dates.map((date, index) => [date, Boolean(holidayResults[index].data)]));
    const isDayOff = (date: string) => isWeekend(date) || holidaysByDate.get(date) === true;

    if (isDayOff(start_date) && isDayOff(nextDay)) {
      throw new Error(`근무기간의 첫날(${start_date})의 다음날이 휴일입니다.`);
    }
    if (isDayOff(end_date)) {
      throw new Error(`근무기간의 마지막날(${end_date})이 휴일입니다.`);
    }
  }
  if (rules === undefined && schedule.work_style === "0" && has_weekend) {
    const supabase = getSupabaseAdmin();
    const isWeekend = (date: string) => {
      const [year, month, day] = date.split("-").map(Number);
      const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      return dayOfWeek === 0 || dayOfWeek === 6;
    };
    const [startHolidayResult, endHolidayResult] = await Promise.all([start_date, end_date].map((date) => supabase
      .from("public_holidays")
      .select("holiday_date")
      .eq("holiday_date", date)
      .eq("selected", "Y")
      .maybeSingle()));
    throwIfError(startHolidayResult.error);
    throwIfError(endHolidayResult.error);
    if (isWeekend(start_date) || startHolidayResult.data) {
      throw new Error(`근무기간의 첫날(${start_date})이 휴일입니다. 근무기간 시작일을 조정하세요.`);
    }
    if (isWeekend(end_date) || endHolidayResult.data) {
      throw new Error(`근무기간의 마지막날(${end_date})이 휴일입니다. 근무기간 종료일을 조정하세요.`);
    }
  }
  const supabase = getSupabaseAdmin();
  const rpcArgs = {
    ...(rules === undefined ? {} : { p_schedule_rules: rules }),
    p_expected_conflicts: confirmedConflicts,
    p_employee_id: employee_id,
    p_worksite_id: worksite_id,
    p_start_date: start_date,
    p_end_date: end_date,
    p_work_style: schedule.work_style ?? null,
    p_has_weekend: has_weekend,
    p_in_time: schedule.in_time ?? null,
    p_out_time: schedule.out_time ?? null,
  };
  const { data, error } = await supabase.rpc("resolve_assignment_overlaps_transactionally", rpcArgs).single();

  if (
    error?.code === "23P01"
    || error?.message.includes("근무기간이 기존 배정과 겹칩니다")
    || error?.message.includes("겹치는 근무기간 배정")
  ) {
    const conflicts = await findAssignmentConflicts(employee_id, start_date, end_date);
    if (conflicts.length) throw new AssignmentOverlapError(conflicts);
  }
  throwIfError(error);
  const result = data as { assignment: AssignmentRow; adjusted_assignments: {
    oldStartDate: string; oldEndDate: string; newPeriods: { startDate: string; endDate: string }[];
  }[] };
  return { assignment: result.assignment, adjustedAssignments: result.adjusted_assignments ?? [] };
}

export async function listAssignmentManagementData() {
  // This endpoint is manager-only. Use the privileged server client because
  // a Route Handler does not forward the browser's Supabase auth cookies to
  // the legacy publishable client, which would make RLS return an empty list.
  const supabase = getSupabaseAdmin();
  const [assignmentsResult, employeesResult, worksitesResult] = await Promise.all([
    supabase.from("work_assignments").select("*").order("start_date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("employees").select("id,name,role,work_style,is_retired"),
    supabase.from("worksites").select("id,name"),
  ]);

  throwIfError(assignmentsResult.error);
  throwIfError(employeesResult.error);
  throwIfError(worksitesResult.error);

  const employeesById = new Map((employeesResult.data ?? []).map((employee) => [employee.id, employee]));
  const worksitesById = new Map((worksitesResult.data ?? []).map((worksite) => [worksite.id, worksite.name]));

  const assignments = (assignmentsResult.data ?? []).map((assignment) => {
    const employee = employeesById.get(assignment.employee_id);

    return {
      ...assignment,
      employee_name: employee?.name ?? "직원 없음",
      employee_role: employee?.role ?? null,
      employee_work_style: employee?.work_style ?? null,
      worksite_name: worksitesById.get(assignment.worksite_id) ?? "근무지 없음",
    };
  }) as AssignmentListRow[];

  return {
    assignments,
    employeeNames: Array.from(
      new Set((employeesResult.data ?? []).filter((employee) => employee.is_retired === false).map((employee) => employee.name)),
    ),
    worksiteNames: Array.from(new Set((worksitesResult.data ?? []).map((worksite) => worksite.name))),
  };
}

export async function listAssignments() {
  return (await listAssignmentManagementData()).assignments;
}

export async function getAssignmentById(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const assignmentId = requireString(id, "배정");
  const { data, error } = await supabase
    .from("work_assignments")
    .select("*,schedule_rules:assignment_schedule_rules(day_type,is_working_day,in_time,out_time)")
    .eq("id", assignmentId)
    .single();

  throwIfError(error);
  return data as AssignmentRow;
}

export async function updateAssignment(input: {
  id: unknown;
  employeeId: unknown;
  worksiteId: unknown;
  startDate?: unknown;
  endDate?: unknown;
}, supabase: SupabaseClient = getSupabase()) {
  const id = requireString(input.id, "배정");
  const employee_id = requireString(input.employeeId, "직원");
  const worksite_id = requireString(input.worksiteId, "근무지");
  const { start_date, end_date } = requireDateRange(input);

  const { error } = await supabase.rpc("update_assignment_with_daily_attendance", {
    p_assignment_id: id,
    p_employee_id: employee_id,
    p_worksite_id: worksite_id,
    p_start_date: start_date,
    p_end_date: end_date,
  });
  throwIfError(error);

  return getAssignmentById(id, supabase);
}

export async function deleteAssignment(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const assignmentId = requireString(id, "배정");
  const { data: assignment, error: assignmentError } = await supabase
    .from("work_assignments")
    .select("employee_id,start_date,end_date")
    .eq("id", assignmentId)
    .single();
  throwIfError(assignmentError);
  if (!assignment) {
    throw new Error("배정 정보를 찾을 수 없습니다.");
  }

  const { data: workRecords, error: recordCheckError } = await supabase
    .from("work_record")
    .select("id,work_intime,work_outtime")
    .eq("employee_id", assignment.employee_id)
    .gte("work_date", assignment.start_date)
    .lte("work_date", assignment.end_date);
  throwIfError(recordCheckError);

  if ((workRecords ?? []).some((record) => record.work_intime || record.work_outtime)) {
    throw new Error("해당 기간에 출퇴근 자료가 있어서 삭제할 수 없습니다.");
  }

  const { error: recordError } = await supabase
    .from("work_record")
    .delete()
    .eq("employee_id", assignment.employee_id)
    .gte("work_date", assignment.start_date)
    .lte("work_date", assignment.end_date);
  throwIfError(recordError);

  const { error } = await supabase.from("work_assignments").delete().eq("id", assignmentId);

  throwIfError(error);
}

export async function deleteAssignmentIncludingAttendance(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const assignmentId = requireString(id, "배정");
  const { error } = await supabase.rpc("delete_assignment_with_attendance", {
    p_assignment_id: assignmentId,
  });

  if (!error) {
    return;
  }

  // Keep the feature usable while a newly-added RPC is waiting for the
  // remote migration/schema cache to catch up. Other RPC errors must still
  // surface instead of silently switching to a multi-statement fallback.
  if (error.code !== "PGRST202") {
    throwIfError(error);
  }

  const { data: assignment, error: assignmentError } = await supabase
    .from("work_assignments")
    .select("employee_id,worksite_id,start_date,end_date")
    .eq("id", assignmentId)
    .maybeSingle();
  throwIfError(assignmentError);
  if (!assignment) {
    throw new Error("배정 정보를 찾을 수 없습니다.");
  }

  const { error: recordError } = await supabase
    .from("work_record")
    .delete()
    .eq("employee_id", assignment.employee_id)
    .eq("worksite_id", assignment.worksite_id)
    .gte("work_date", assignment.start_date)
    .lte("work_date", assignment.end_date);
  throwIfError(recordError);

  const { error: assignmentDeleteError } = await supabase
    .from("work_assignments")
    .delete()
    .eq("id", assignmentId);
  throwIfError(assignmentDeleteError);
}

export async function deleteAssignmentAfterToday(id: unknown, supabase: SupabaseClient = getSupabase()) {
  const assignmentId = requireString(id, "배정");
  const { error } = await supabase.rpc("delete_assignment_after_today", {
    p_assignment_id: assignmentId,
  });

  if (!error) {
    return;
  }

  // Keep the feature usable while a newly-added RPC is waiting for the
  // remote migration/schema cache to catch up. Other RPC errors must still
  // surface instead of silently switching to a multi-statement fallback.
  if (error.code !== "PGRST202") {
    throwIfError(error);
  }

  const { data: assignment, error: assignmentError } = await supabase
    .from("work_assignments")
    .select("employee_id,worksite_id,start_date,end_date")
    .eq("id", assignmentId)
    .maybeSingle();
  throwIfError(assignmentError);
  if (!assignment) {
    throw new Error("배정 정보를 찾을 수 없습니다.");
  }

  const { data: workRecords, error: recordReadError } = await supabase
    .from("work_record")
    .select("id,work_date,work_intime")
    .eq("employee_id", assignment.employee_id)
    .eq("worksite_id", assignment.worksite_id)
    .gte("work_date", assignment.start_date)
    .lte("work_date", assignment.end_date);
  throwIfError(recordReadError);

  const today = todayDate();
  const recordIdsToDelete = (workRecords ?? [])
    .filter((record) => record.work_date > today || (record.work_date === today && !record.work_intime))
    .map((record) => record.id);

  if (recordIdsToDelete.length > 0) {
    const { error: recordDeleteError } = await supabase
      .from("work_record")
      .delete()
      .in("id", recordIdsToDelete);
    throwIfError(recordDeleteError);
  }

  const { error: assignmentDeleteError } = await supabase
    .from("work_assignments")
    .delete()
    .eq("id", assignmentId);
  throwIfError(assignmentDeleteError);
}

export async function authenticateGuard(input: { name: unknown; phone: unknown }) {
  const name = requireString(input.name, "이름");
  const phone = requireString(input.phone, "연락처");
  // Guard login is a legacy name/phone flow, so there is no Supabase Auth
  // session to attach to the publishable client. Read the login data on the
  // server with the privileged client so employee RLS cannot turn a valid
  // employee into a false "not found" response.
  const supabase = getSupabaseAdmin();

  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select("*")
    .eq("name", name)
    .eq("phone_normalized", normalizePhone(phone))
    .maybeSingle();

  throwIfError(employeeError);
  if (!employee) {
    throw new Error("등록된 직원 정보와 일치하지 않습니다.");
  }

  if (employee.is_retired) {
    throw new Error("해당직원은 퇴직처리되었습니다.");
  }

  return loadGuardSessionByEmployee(employee as EmployeeRow);
}

export async function loadGuardSessionByEmployee(employee: EmployeeRow) {
  const supabase = getSupabaseAdmin();
  const today = todayDate();
  const dayStart = new Date(`${today}T00:00:00+09:00`);
  const tomorrowStart = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  // The assignment and candidate work records are independent. Keep the full
  // row for the selected attendance (existing response contract), but project
  // the same narrow scheduledAttendances shape for all candidate records.
  const [assignmentResult, scheduledAttendanceResult] = await Promise.all([
    supabase
      .from("work_assignments")
      .select("*")
      .eq("employee_id", employee.id)
      .lte("start_date", today)
      .gte("end_date", today)
      .maybeSingle(),
    supabase
      .from("work_record")
      .select("*")
      .eq("employee_id", employee.id)
      .or(`work_date.eq.${today},and(outtime.gte.${dayStart.toISOString()},outtime.lt.${tomorrowStart.toISOString()})`)
      .order("work_date", { ascending: true }),
  ]);
  throwIfError(assignmentResult.error);
  throwIfError(scheduledAttendanceResult.error);
  const assignment = assignmentResult.data;
  const candidateAttendances = (scheduledAttendanceResult.data ?? []) as AttendanceRow[];
  const scheduledAttendances = candidateAttendances.map((row): ScheduledAttendanceRow => ({
    id: row.id,
    employee_id: row.employee_id,
    worksite_id: row.worksite_id,
    work_date: row.work_date,
    intime: row.intime,
    outtime: row.outtime,
    work_intime: row.work_intime,
    work_outtime: row.work_outtime,
    intime_status: row.intime_status,
  }));
  const selectedSchedule = selectGuardWorkSchedule(scheduledAttendances);

  const selectedDateIsCovered = Boolean(
    selectedSchedule
    && assignment
    && assignment.worksite_id === selectedSchedule.worksite_id
    && assignment.start_date <= selectedSchedule.work_date
    && assignment.end_date >= selectedSchedule.work_date,
  );
  const selectedWorksiteId = selectedSchedule?.worksite_id ?? assignment?.worksite_id ?? null;
  // Once the selected schedule is known, the historical assignment lookup and
  // the worksite lookup are independent.
  const [selectedAssignmentResult, worksiteResult] = await Promise.all([
    selectedSchedule && !selectedDateIsCovered
      ? supabase.from("work_assignments").select("*")
        .eq("employee_id", employee.id)
        .eq("worksite_id", selectedSchedule.worksite_id)
        .lte("start_date", selectedSchedule.work_date)
        .gte("end_date", selectedSchedule.work_date)
        .maybeSingle()
      : { data: selectedDateIsCovered ? assignment : null, error: null },
    selectedWorksiteId
      ? supabase.from("worksites").select("*").eq("id", selectedWorksiteId).maybeSingle()
      : { data: null, error: null },
  ]);
  throwIfError(selectedAssignmentResult.error);
  throwIfError(worksiteResult.error);
  const selectedAssignment = selectedAssignmentResult.data as AssignmentRow | null;
  const sessionAssignment = selectedSchedule ? selectedAssignment ?? assignment as AssignmentRow | null : assignment as AssignmentRow | null;
  const attendance = selectedSchedule
    ? candidateAttendances.find((row) => row.id === selectedSchedule.id) ?? null
    : null;
  const isDayOff = Boolean(
    (selectedAssignment || assignment) &&
    (!selectedSchedule || selectedSchedule.intime_status === "3"),
  );

  return {
    employee: employee as EmployeeRow,
    assignment: sessionAssignment,
    worksite: worksiteResult.data as WorksiteRow | null,
    attendance,
    scheduledAttendances,
    isDayOff,
  };
}

async function findLatestOpenAttendance(supabase: SupabaseClient, employeeId: string) {
  const { data, error } = await supabase
    .from("work_record")
    .select("*")
    .eq("employee_id", employeeId)
    .not("work_intime", "is", null)
    .is("work_outtime", null)
    .order("work_intime", { ascending: false })
    .limit(1)
    .maybeSingle();

  throwIfError(error);
  return data as AttendanceRow | null;
}

async function findOpenAttendanceByWorkDate(supabase: SupabaseClient, employeeId: string, workDate: string) {
  const { data, error } = await supabase
    .from("work_record")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("work_date", workDate)
    .not("work_intime", "is", null)
    .is("work_outtime", null)
    .maybeSingle();

  throwIfError(error);
  return data as AttendanceRow | null;
}

export async function loadGuardSessionByEmployeeId(employeeIdInput: unknown) {
  const employeeId = requireString(employeeIdInput, "경비원");
  const supabase = getSupabaseAdmin();
  const { data: employee, error } = await supabase
    .from("employees")
    .select("*")
    .eq("id", employeeId)
    .maybeSingle();

  throwIfError(error);
  if (!employee) {
    throw new Error("등록된 직원 정보를 찾을 수 없습니다.");
  }

  if (employee.is_retired) {
    throw new Error("해당직원은 퇴직처리되었습니다.");
  }

  return loadGuardSessionByEmployee(employee as EmployeeRow);
}

export async function clockIn(input: {
  employeeId: unknown;
  worksiteId: unknown;
  latitude: unknown;
  longitude: unknown;
  workDate?: unknown;
}) {
  const employee_id = requireString(input.employeeId, "직원");
  const worksite_id = requireString(input.worksiteId, "근무지");
  const latitude = requireNumber(input.latitude, "위도");
  const longitude = requireNumber(input.longitude, "경도");
  const workDate = typeof input.workDate === "string" && input.workDate.trim()
    ? requireDate(input.workDate, "근무일")
    : todayDate();
  // Guard authentication is a legacy name/phone flow without a Supabase Auth
  // session. Use the server client so RLS cannot hide the guard's assignment
  // or attendance record from the attendance API.
  const supabase = getSupabaseAdmin();

  const { data: assignment, error: assignmentError } = await supabase
    .from("work_assignments")
    .select("*")
    .eq("employee_id", employee_id)
    .eq("worksite_id", worksite_id)
    .lte("start_date", workDate)
    .gte("end_date", workDate)
    .maybeSingle();

  throwIfError(assignmentError);
  if (!assignment) {
    throw new Error(workDate === todayDate() ? "오늘 배정된 근무지가 없습니다." : "선택한 근무일에 배정된 근무지가 없습니다.");
  }
  const { data: worksite, error: worksiteError } = await supabase
    .from("worksites")
    .select("*")
    .eq("id", worksite_id)
    .single();

  throwIfError(worksiteError);

  const decision = canClockIn({
    worksite: {
      id: worksite.id,
      name: worksite.name,
      latitude: worksite.gps_info.latitude,
      longitude: worksite.gps_info.longitude,
      radiusMeters: worksite.radius_meters,
    },
    currentLatitude: latitude,
    currentLongitude: longitude,
  });

  if (!decision.allowed) {
    throw new Error(decision.reason);
  }

  const { data: existingRecord, error: existingRecordError } = await supabase
    .from("work_record")
    .select("id,intime,outtime,work_intime,work_outtime,intime_status")
    .eq("employee_id", employee_id)
    .eq("work_date", workDate)
    .maybeSingle();

  throwIfError(existingRecordError);
  if (existingRecord?.intime_status === "3") {
    throw new Error(workDate === todayDate() ? "오늘은 휴가로 등록되어 출근할 수 없습니다." : "선택한 근무일은 휴가로 등록되어 출근할 수 없습니다.");
  }
  if (!existingRecord?.intime) {
    throw new Error(workDate === todayDate() ? "오늘은 근무 예정이 없어 출근할 수 없습니다." : "선택한 근무일은 근무 예정이 없어 출근할 수 없습니다.");
  }
  if (existingRecord?.work_intime) {
    throw new Error("이미 출근 처리되었습니다.");
  }

  const work_intime = new Date().toISOString();
  const intime_status = existingRecord?.intime && work_intime > existingRecord.intime ? "1" : "2";
  const recordValues = {
    employee_id,
    worksite_id,
    work_date: workDate,
    work_intime,
    intime_status,
    outtime_status: "0",
    updated_at: new Date().toISOString(),
  };
  const data = await saveAttendance(supabase, {
    recordId: existingRecord?.id,
    values: recordValues,
    guardClockIn: true,
  });
  return data as AttendanceRow;
}

export async function clockOut(input: {
  employeeId: unknown;
  latitude: unknown;
  longitude: unknown;
  workDate?: unknown;
}) {
  const employee_id = requireString(input.employeeId, "직원");
  const latitude = requireNumber(input.latitude, "위도");
  const longitude = requireNumber(input.longitude, "경도");
  const workDate = typeof input.workDate === "string" && input.workDate.trim()
    ? requireDate(input.workDate, "근무일")
    : null;
  // The guard session is not a Supabase Auth session, so the publishable
  // client would not be able to see the existing attendance row under RLS.
  const supabase = getSupabaseAdmin();

  const attendance = workDate
    ? await findOpenAttendanceByWorkDate(supabase, employee_id, workDate)
    : await findLatestOpenAttendance(supabase, employee_id);

  const attendanceRecord = attendance?.work_intime
    ? {
        id: attendance.id,
        employeeId: attendance.employee_id,
        worksiteId: attendance.worksite_id,
        clockInAt: attendance.work_intime,
        clockOutAt: attendance.work_outtime,
      }
    : null;
  const decision = canClockOut(attendanceRecord);

  if (!decision.allowed) {
    throw new Error(decision.reason);
  }

  if (!attendance) {
    throw new Error(decision.reason);
  }

  const { data: worksite, error: worksiteError } = await supabase
    .from("worksites")
    .select("*")
    .eq("id", attendance.worksite_id)
    .single();

  throwIfError(worksiteError);

  const locationDecision = canClockOutAtWorksite({
    attendance: attendanceRecord,
    worksite: {
      id: worksite.id,
      name: worksite.name,
      latitude: worksite.gps_info.latitude,
      longitude: worksite.gps_info.longitude,
      radiusMeters: worksite.radius_meters,
    },
    currentLatitude: latitude,
    currentLongitude: longitude,
  });

  if (!locationDecision.allowed) {
    throw new Error(locationDecision.reason);
  }

  const work_outtime = new Date().toISOString();
  const isEarlyDeparture = Boolean(attendance.outtime && work_outtime < attendance.outtime);
  const { data, error } = await supabase
    .from("work_record")
    .update({
      work_outtime,
      intime_status: attendance.intime_status,
      outtime_status: isEarlyDeparture ? "1" : "2",
      updated_at: new Date().toISOString(),
    })
    .eq("id", attendance.id)
    .select("*")
    .single();

  throwIfError(error);
  return data as AttendanceRow;
}
