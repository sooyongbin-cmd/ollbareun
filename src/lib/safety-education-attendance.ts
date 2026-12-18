import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { educationPeriodStart, educationToday, educationTypes, educationTypeLabels, isEducationResourceForDate, type EducationType } from "@/lib/education-periods";

type AttendanceRecord = {
  employee_id: string;
  work_date: string;
  employees: AttendanceEmployee | AttendanceEmployee[] | null;
};

type AttendanceEmployee = { name: string; role?: string; work_style?: string | null };

type CompletionRecord = {
  employee_id: string;
  work_date: string | null;
  education_type: string;
  completed_at: string | null;
  employees?: { name: string } | { name: string }[] | null;
};



export type DailyEducationAttendanceRow = {
  employeeId: string;
  employeeName: string;
  employeeRole: string;
  workStyle: string;
  workDate: string;
} & Record<EducationType, number>;

export type EducationResourceCounts = Record<EducationType, number>;

export type MonthlyEducationSummaryRow = {
  employeeId: string;
  employeeName: string;
  monthly: number;
  quarterly: number;
  semiannual: number;
  other: number;
  completedAt?: Partial<Record<Exclude<EducationType, "daily">, string | null>>;
};

export type MonthlyEducationDetailRow = {
  employeeId: string;
  employeeName: string;
  workDate: string;
  daily: boolean;
  dailyCompletedAt?: string | null;
  subjects: { resourceId: string; isCompleted: boolean | null; completedAt?: string | null }[];
};

function throwIfError(error: { message?: string } | null) {
  if (error) throw new Error(error.message || "교육이수 자료를 불러오지 못했습니다.");
}

async function readAll<T>(
  queryForPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
) {
  const rows: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await queryForPage(from, from + 499);
    throwIfError(error);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

function isValidDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function monthBounds(yearMonth: string) {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) throw new Error("조회 년월을 확인하세요.");
  const [year, month] = yearMonth.split("-").map(Number);
  const firstDate = new Date(Date.UTC(year, month - 1, 1));
  if (firstDate.toISOString().slice(0, 7) !== yearMonth) throw new Error("조회 년월을 확인하세요.");
  const nextMonth = new Date(Date.UTC(year, month, 1));
  return {
    from: `${yearMonth}-01`,
    to: new Date(nextMonth.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    nextMonth: nextMonth.toISOString().slice(0, 10),
  };
}

function kstDateTime(date: string) {
  return `${date}T00:00:00+09:00`;
}

function employeeName(record: AttendanceRecord | CompletionRecord) {
  const relation = record.employees;
  const employee = Array.isArray(relation) ? relation[0] : relation;
  return employee?.name ?? "";
}

function getAttendanceQuery(dateFrom: string, dateToExclusive: string, employeeId?: string, employeeIds?: string[]) {
  const start = kstDateTime(dateFrom);
  const end = kstDateTime(dateToExclusive);
  const supabase = getSupabaseAdmin();
  return (from: number, to: number) => {
    const query = supabase.from("work_record")
    .select("employee_id,work_date,employees!inner(name,role,work_style)")
    .not("work_intime", "is", null)
    .or(`and(work_intime.gte.${start},work_intime.lt.${end}),and(outtime.gte.${start},outtime.lt.${end})`)
    .order("work_date", { ascending: true })
    .order("employee_id", { ascending: true });
    if (employeeIds) query.in("employee_id", employeeIds);
    return (employeeId ? query.eq("employee_id", employeeId) : query).range(from, to);
  };
}

function getWorkDateAttendanceQuery(dateFrom: string, dateToExclusive: string, employeeId?: string) {
  const supabase = getSupabaseAdmin();
  return (from: number, to: number) => {
    const query = supabase.from("work_record")
    .select("employee_id,work_date,employees!inner(name)")
    .gte("work_date", dateFrom)
    .lt("work_date", dateToExclusive)
    .not("work_intime", "is", null)
    .order("work_date", { ascending: false })
    .order("employee_id", { ascending: true });
    return (employeeId ? query.eq("employee_id", employeeId) : query).range(from, to);
  };
}

export async function listDailyEducationAttendingEmployeeIds(date: string, employeeIds: string[]) {
  if (!isValidDate(date)) throw new Error("조회 날짜를 확인하세요.");
  if (employeeIds.length === 0) return [];

  const nextDate = new Date(`${date}T00:00:00.000Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const rows = await readAll<AttendanceRecord>(
    getAttendanceQuery(date, nextDate.toISOString().slice(0, 10), undefined, employeeIds),
  );
  return [...new Set(rows.map((row) => row.employee_id))];
}

export async function loadDailyEducationAttendance(date = educationToday()): Promise<{
  rows: DailyEducationAttendanceRow[];
  resourceCounts: EducationResourceCounts;
}> {
  if (!isValidDate(date)) throw new Error("조회 날짜를 확인하세요.");
  const nextDate = new Date(`${date}T00:00:00.000Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const supabase = getSupabaseAdmin();
  type Resource = { id: string; title: string; education_type: string; startdate: string; enddate: string };
  const [attendanceRows, resourceRows] = await Promise.all([
    readAll<AttendanceRecord>(getAttendanceQuery(date, nextDate.toISOString().slice(0, 10))),
    readAll<Resource>((from, to) => supabase.from("education_resources")
      .select("id,title,education_type,startdate,enddate")
      .lte("startdate", date).gte("enddate", date).order("id").range(from, to)),
  ]);
  const resources = resourceRows.filter((resource) => isEducationResourceForDate(resource, date));
  const resourceCounts: EducationResourceCounts = { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 };
  const resourcesByType = new Map<EducationType, Resource[]>();
  for (const type of educationTypes) {
    const matches = resources.filter((resource) => resource.education_type === educationTypeLabels[type]);
    resourceCounts[type] = matches.length;
    resourcesByType.set(type, matches);
  }
  const attendanceByEmployee = new Map<string, AttendanceRecord>();
  attendanceRows.forEach((record) => {
    const previous = attendanceByEmployee.get(record.employee_id);
    if (!previous || record.work_date > previous.work_date) attendanceByEmployee.set(record.employee_id, record);
  });
  const employeeIds = [...attendanceByEmployee.keys()];
  const completionStart = resources.reduce((start, resource) =>
    resource.education_type !== educationTypeLabels.daily && resource.startdate < start ? resource.startdate : start, date);
  const completions = employeeIds.length && resources.length
    ? await readAll<CompletionRecord & { title: string }>((from, to) => supabase.from("education_completions")
      .select("employee_id,work_date,title,education_type,completed_at")
      .in("employee_id", employeeIds).gte("work_date", completionStart).lte("work_date", date)
      .order("id").range(from, to))
    : [];
  const latestCompletionDates = new Map<string, string>();
  for (const record of completions) {
    if (!record.work_date || record.work_date > date) continue;
    const key = JSON.stringify([record.employee_id, record.title, record.education_type]);
    const previous = latestCompletionDates.get(key);
    if (!previous || record.work_date > previous) latestCompletionDates.set(key, record.work_date);
  }
  const rows = employeeIds.map((id): DailyEducationAttendanceRow => {
    const counts: EducationResourceCounts = { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 };
    for (const type of educationTypes) {
      counts[type] = (resourcesByType.get(type) ?? []).filter((resource) => {
        const completedDate = latestCompletionDates.get(JSON.stringify([id, resource.title, resource.education_type]));
        return completedDate !== undefined && (type === "daily"
          ? completedDate === date
          : completedDate >= resource.startdate);
      }).length;
    }
    const record = attendanceByEmployee.get(id)!;
    const employee = Array.isArray(record.employees) ? record.employees[0] : record.employees;
    const workStyle = employee?.work_style === "0" ? "일반근무"
      : employee?.work_style === "1" ? "격일근무" : employee?.work_style === "2" ? "야간근무" : "-";
    return {
      employeeId: id, employeeName: employee?.name ?? "", employeeRole: employee?.role ?? "-",
      workStyle, workDate: record.work_date, ...counts,
    };
  }).sort((left, right) => left.employeeName.localeCompare(right.employeeName, "ko-KR") || left.employeeId.localeCompare(right.employeeId));
  return { rows, resourceCounts };
}

export async function loadMonthlyEducationAttendance(yearMonth: string, employeeId?: string) {
  const { from: monthStart, nextMonth } = monthBounds(yearMonth);
  const attendanceRows = await readAll<AttendanceRecord>(getAttendanceQuery(monthStart, nextMonth, employeeId));
  const namesByEmployee = new Map<string, string>();
  attendanceRows.forEach((record) => namesByEmployee.set(record.employee_id, employeeName(record)));
  const employeeIds = [...namesByEmployee.keys()];

  const supabase = getSupabaseAdmin();
  type Resource = { id: string; title: string; education_type: string; startdate: string; enddate: string };
  const resources = (await readAll<Resource>((from, to) => supabase.from("education_resources")
    .select("id,title,education_type,startdate,enddate")
    .lt("startdate", nextMonth).gte("enddate", monthStart).order("id").range(from, to)))
    .filter((resource) => resource.startdate < nextMonth && resource.enddate >= monthStart);
  const resourceCounts: EducationResourceCounts = { daily: 0, monthly: 0, quarterly: 0, semiannual: 0, other: 0 };
  const monthlyTypes = ["monthly", "quarterly", "semiannual", "other"] as const;
  const resourcesByType = new Map<EducationType, Resource[]>();
  for (const type of educationTypes) {
    const matches = resources.filter((resource) => resource.education_type === educationTypeLabels[type]);
    resourceCounts[type] = matches.length;
    resourcesByType.set(type, matches);
  }
  const yearStart = `${yearMonth.slice(0, 4)}-01-01`;
  const resourcesBySnapshot = new Map<string, { resource: Resource; periodStart: string }[]>();
  for (const type of monthlyTypes) {
    const periodStart = type === "other" ? yearStart : educationPeriodStart(type, monthStart);
    for (const resource of resourcesByType.get(type) ?? []) {
      const key = JSON.stringify([resource.title, resource.education_type]);
      const matches = resourcesBySnapshot.get(key) ?? [];
      matches.push({ resource, periodStart });
      resourcesBySnapshot.set(key, matches);
    }
  }
  // A quarterly, semiannual or annual completion can predate the selected month.
  const periodCompletions = employeeIds.length && resourcesBySnapshot.size
    ? await readAll<CompletionRecord & { title: string }>((from, to) => supabase.from("education_completions")
      .select("employee_id,work_date,title,education_type,completed_at")
      .in("employee_id", employeeIds).in("education_type", monthlyTypes.map((type) => educationTypeLabels[type]))
      .gte("work_date", yearStart).lt("work_date", nextMonth)
      .order("id").range(from, to))
    : [];
  const completed = new Set<string>();
  const completedAtBySubject = new Map<string, string>();
  for (const record of periodCompletions) {
    if (!record.work_date || record.work_date < yearStart || record.work_date >= nextMonth) continue;
    const matches = resourcesBySnapshot.get(JSON.stringify([record.title, record.education_type])) ?? [];
    for (const { resource, periodStart } of matches) {
      if (record.work_date < periodStart || !isEducationResourceForDate(resource, record.work_date)) continue;
      const key = JSON.stringify([record.employee_id, resource.id]);
      completed.add(key);
      if (!record.completed_at || !Number.isFinite(Date.parse(record.completed_at))) continue;
      const previous = completedAtBySubject.get(key);
      if (!previous || Date.parse(record.completed_at) > Date.parse(previous)) completedAtBySubject.set(key, record.completed_at);
    }
  }
  const summaryRows = employeeIds.map((id): MonthlyEducationSummaryRow => {
    const counts = { monthly: 0, quarterly: 0, semiannual: 0, other: 0 };
    const completedAt: NonNullable<MonthlyEducationSummaryRow["completedAt"]> = {};
    for (const type of monthlyTypes) {
      counts[type] = (resourcesByType.get(type) ?? []).filter((resource) =>
        completed.has(JSON.stringify([id, resource.id]))).length;
      const times = (resourcesByType.get(type) ?? []).flatMap((resource) => {
        const time = completedAtBySubject.get(JSON.stringify([id, resource.id]));
        return time ? [time] : [];
      });
      completedAt[type] = times.length ? times.reduce((latest, time) => Date.parse(time) > Date.parse(latest) ? time : latest) : null;
    }
    return { employeeId: id, employeeName: namesByEmployee.get(id) ?? "", ...counts, completedAt };
  }).sort((left, right) => left.employeeName.localeCompare(right.employeeName, "ko-KR") || left.employeeId.localeCompare(right.employeeId));
  const detailAttendanceRows = await readAll<AttendanceRecord>(getWorkDateAttendanceQuery(monthStart, nextMonth, employeeId));
  const detailEmployeeIds = [...new Set(detailAttendanceRows.map((record) => record.employee_id))];
  const detailWorkDates = [...new Set(detailAttendanceRows.map((record) => record.work_date))];
  const dailySubjects = (await readAll<Resource>((from, to) => supabase.from("education_resources")
    .select("id,title,education_type,startdate,enddate").eq("education_type", "일일")
    .lt("startdate", nextMonth).gte("enddate", monthStart).order("title").order("id").range(from, to)))
    .filter((resource) => resource.education_type === "일일" && resource.startdate < nextMonth && resource.enddate >= monthStart);
  let dailyDetailCompletions: (CompletionRecord & { title: string })[] = [];
  if (detailEmployeeIds.length && detailWorkDates.length) {
    const supabase = getSupabaseAdmin();
    dailyDetailCompletions = await readAll<CompletionRecord & { title: string }>((from, to) => supabase.from("education_completions")
      .select("employee_id,work_date,title,education_type,completed_at")
      .in("employee_id", detailEmployeeIds)
      .in("work_date", detailWorkDates)
      .eq("education_type", "일일")
      .order("employee_id", { ascending: true })
      .order("work_date", { ascending: true })
      .range(from, to));
  }

  const dailyDetailCompletionKeys = new Set(dailyDetailCompletions.map((record) => JSON.stringify([record.employee_id, record.work_date, record.title, record.education_type])));
  const completedAtByKey = new Map<string, string>();
  for (const record of dailyDetailCompletions) {
    if (!record.completed_at || !Number.isFinite(Date.parse(record.completed_at))) continue;
    const key = JSON.stringify([record.employee_id, record.work_date, record.title, record.education_type]);
    const previous = completedAtByKey.get(key);
    if (!previous || Date.parse(record.completed_at) > Date.parse(previous)) completedAtByKey.set(key, record.completed_at);
  }
  const detailByEmployeeDay = new Map<string, MonthlyEducationDetailRow>();
  detailAttendanceRows.forEach((record) => {
    const key = `${record.employee_id}:${record.work_date}`;
    const subjects = dailySubjects.map((resource) => {
      const applicable = isEducationResourceForDate(resource, record.work_date);
      const key = JSON.stringify([record.employee_id, record.work_date, resource.title, "일일"]);
      return {
        resourceId: resource.id,
        isCompleted: applicable ? dailyDetailCompletionKeys.has(key) : null,
        completedAt: applicable ? completedAtByKey.get(key) ?? null : null,
      };
    });
    const completedTimes = subjects.filter((subject) => subject.isCompleted !== null).map((subject) => subject.completedAt);
    const validTimes = completedTimes.filter((time): time is string => time !== null);
    const dailyCompletedAt = validTimes.length > 0 && validTimes.length === completedTimes.length
      ? validTimes.reduce((latest, time) => Date.parse(time) > Date.parse(latest) ? time : latest) : null;
    if (!detailByEmployeeDay.has(key)) detailByEmployeeDay.set(key, {
      employeeId: record.employee_id,
      employeeName: employeeName(record),
      workDate: record.work_date,
      daily: subjects.some((subject) => subject.isCompleted !== null) && subjects.every((subject) => subject.isCompleted !== false),
      dailyCompletedAt,
      subjects,
    });
  });
  const detailRows = [...detailByEmployeeDay.values()].sort((left, right) =>
    left.employeeName.localeCompare(right.employeeName, "ko-KR")
      || left.workDate.localeCompare(right.workDate)
      || left.employeeId.localeCompare(right.employeeId));

  return { summaryRows, detailRows, resourceCounts, dailySubjects: dailySubjects.map(({ id, title }) => ({ id, title })) };
}
