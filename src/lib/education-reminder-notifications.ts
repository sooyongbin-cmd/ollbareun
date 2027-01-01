import { randomUUID } from "node:crypto";
import { sendCountedEducationApns } from "./worker-education-badges";
import { readAllEducationRows } from "./education-completions";
import { educationPeriodStart, isEducationResourceForDate, type EducationType } from "./education-periods";
import { listDailyEducationAttendingEmployeeIds, loadMonthlyEducationAttendance } from "./safety-education-attendance";
import webpush from "web-push";
import { countMissingPeriodicEducation } from "./monthly-education-summary";
import { notificationBranding } from "./notification-branding";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

type EmployeeRow = {
  id: string;
  name: string;
  is_retired: boolean;
};

type PushSubscriptionRow = {
  employee_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type EducationReminderJob = {
  work_record_id: string;
  employee_id: string;
  work_date: string;
  due_at: string;
  attempts: number;
};

type EducationResourceSnapshot = {
  id: string;
  title: string;
  created_at: string;
  education_type: string;
  startdate: string;
  enddate: string;
};

type EducationCompletionSnapshot = {
  id: string;
  employee_id: string;
  title: string;
  work_date: string;
  education_type: string;
};

const educationTypeByKoreanName: Record<string, EducationType> = {
  "일일": "daily",
  "월간": "monthly",
  "분기": "quarterly",
  "반기": "semiannual",
  "기타": "other",
};

const reminderJobBatchSize = 50;
const reminderJobRetryLimit = 8;
const reminderJobRetryDelayMs = 10 * 60 * 1000;

export type EducationReminderResult = {
  success: true;
  successCount: number;
  failedCount: number;
  unregisteredCount: number;
  notifiedEmployees: string[];
  notifiedEmployeeIds: string[];
  unregisteredEmployees: string[];
  unregisteredEmployeeIds: string[];
  failedEmployees: { employeeId: string; employeeName: string; reason: string }[];
};

type SendEducationReminderNotificationsInput = {
  workDate: string;
  employeeIds: string[];
};

type EducationReminderTarget = Pick<EducationReminderJob, "work_record_id" | "employee_id" | "work_date">;

const educationReminderUrl = "/guard/main/safety";

function configureWebPush() {
  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";

  if (!vapidPublicKey || !vapidPrivateKey) {
    throw new Error("VAPID 키가 구성되지 않았습니다.");
  }

  webpush.setVapidDetails("mailto:admin@ollbareun.com", vapidPublicKey, vapidPrivateKey);
}

function getErrorReason(error: unknown) {
  if (error && typeof error === "object" && "statusCode" in error) {
    const statusCode = (error as { statusCode: number }).statusCode;
    if (statusCode === 410 || statusCode === 404) {
      return `기기 토큰 만료 또는 세션 만료 (HTTP ${statusCode})`;
    }
    return `네트워크/서버 오류 (HTTP ${statusCode})`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }

  return "알 수 없는 전송 오류";
}

export async function sendEducationReminderNotifications(
  { workDate, employeeIds }: SendEducationReminderNotificationsInput,
): Promise<EducationReminderResult> {
  const supabase = getSupabaseAdmin();
  const attendingIds = await listDailyEducationAttendingEmployeeIds(workDate, employeeIds);
  const jobs = attendingIds.map((id) => ({ work_record_id: id, employee_id: id, work_date: workDate }));
  const { employees, missingCounts } = await loadEducationReminderTargets(supabase, jobs);
  const targets = employees.flatMap((employee) => {
    const missingCount = missingCounts.get(employee.id) ?? 0;
    return employee.is_retired || missingCount === 0 ? [] : [{
      employeeId: employee.id, employeeName: employee.name, missingCount,
    }];
  });

  return sendReminderTargets(supabase, targets);
}

/** Recheck the selected monthly report on the server, without requiring today's attendance. */
export async function sendMonthlyEducationReminderNotifications(
  { yearMonth, employeeIds }: { yearMonth: string; employeeIds: string[] },
): Promise<EducationReminderResult> {
  const supabase = getSupabaseAdmin();
  const selectedIds = new Set(employeeIds);
  if (selectedIds.size === 0) return sendReminderTargets(supabase, []);
  const { summaryRows, resourceCounts } = await loadMonthlyEducationAttendance(yearMonth);
  const missingByEmployee = new Map(summaryRows
    .filter((row) => selectedIds.has(row.employeeId))
    .map((row) => [row.employeeId, countMissingPeriodicEducation(row, resourceCounts)] as const)
    .filter(([, count]) => count > 0));
  if (!missingByEmployee.size) return sendReminderTargets(supabase, []);
  const { data, error } = await supabase.from("employees").select("id, name, is_retired").in("id", [...missingByEmployee.keys()]);
  if (error) throw new Error(error.message);
  const targets = ((data ?? []) as EmployeeRow[]).flatMap((employee) => {
    const missingCount = missingByEmployee.get(employee.id) ?? 0;
    return employee.is_retired || missingCount === 0 ? [] : [{ employeeId: employee.id, employeeName: employee.name, missingCount }];
  });
  return sendReminderTargets(supabase, targets, yearMonth);
}

async function sendReminderTargets(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  targets: { employeeId: string; employeeName: string; missingCount: number }[],
  yearMonth?: string,
): Promise<EducationReminderResult> {
  const eventKey = `manual:${randomUUID()}`;
  const targetEmployeeIds = targets.map((target) => target.employeeId);
  let subscriptions: PushSubscriptionRow[] = [];

  if (targetEmployeeIds.length > 0) {
    const subscriptionsResult = await supabase
      .from("push_subscriptions")
      .select("employee_id, endpoint, p256dh, auth")
      .in("employee_id", targetEmployeeIds);

    if (subscriptionsResult.error) throw new Error(subscriptionsResult.error.message);
    subscriptions = (subscriptionsResult.data ?? []) as PushSubscriptionRow[];
  }

  const subscriptionMap = new Map<string, PushSubscriptionRow[]>();
  subscriptions.forEach((subscription) => {
    const list = subscriptionMap.get(subscription.employee_id) ?? [];
    list.push(subscription);
    subscriptionMap.set(subscription.employee_id, list);
  });

  const notifiedEmployees: string[] = [];
  const notifiedEmployeeIds: string[] = [];
  const unregisteredEmployees: string[] = [];
  const unregisteredEmployeeIds: string[] = [];
  const failedEmployees: { employeeId: string; employeeName: string; reason: string }[] = [];
  const deleteSubscriptionEndpoints: string[] = [];
  let successCount = 0;
  let failedCount = 0;

  await Promise.all(
    targets.map(async (target) => {
      const employeeSubs = subscriptionMap.get(target.employeeId) ?? [];

      if (employeeSubs.length === 0) {
        unregisteredEmployees.push(target.employeeName);
        unregisteredEmployeeIds.push(target.employeeId);
        return;
      }

      const payload = attendanceReminderPayload(target.employeeName, target.missingCount);
      if (yearMonth) {
        payload.body = `${target.employeeName} 님 ${yearMonth} 기준 월별·분기·반기·연간 미이수 교육 ${target.missingCount}건을 확인해주세요.`;
      }

      let employeeNotified = false;
      let lastErrorReason = "";

      for (const sub of employeeSubs) {
        try {
          await sendEducationPush(supabase, sub, payload, eventKey);
          successCount++;
          employeeNotified = true;
        } catch (error) {
          failedCount++;
          const reason = getErrorReason(error);
          lastErrorReason = reason;
          if (reason.includes("HTTP 410") || reason.includes("HTTP 404")) {
            deleteSubscriptionEndpoints.push(sub.endpoint);
          }
        }
      }

      if (employeeNotified) {
        notifiedEmployees.push(target.employeeName);
        notifiedEmployeeIds.push(target.employeeId);
      } else {
        failedEmployees.push({
          employeeId: target.employeeId,
          employeeName: target.employeeName,
          reason: lastErrorReason || "기기 전송 실패",
        });
      }
    }),
  );

  if (deleteSubscriptionEndpoints.length > 0) {
    await supabase.from("push_subscriptions").delete().in("endpoint", deleteSubscriptionEndpoints);
  }

  return {
    success: true,
    successCount,
    failedCount,
    unregisteredCount: unregisteredEmployees.length,
    notifiedEmployees,
    notifiedEmployeeIds,
    unregisteredEmployees,
    unregisteredEmployeeIds,
    failedEmployees,
  };
}

export function getMissingEducationCounts(jobs: EducationReminderTarget[], resources: EducationResourceSnapshot[], completions: EducationCompletionSnapshot[]) {
  const completionDatesByResource = new Map<string, string[]>();
  completions.forEach((completion) => {
    if (!educationTypeByKoreanName[completion.education_type]) return;
    const key = `${completion.employee_id}\u0000${completion.title}\u0000${completion.education_type}`;
    const dates = completionDatesByResource.get(key) ?? [];
    dates.push(completion.work_date);
    completionDatesByResource.set(key, dates);
  });

  return new Map(jobs.map((job) => {
    const dateEnd = new Date(`${job.work_date}T23:59:59.999+09:00`).getTime();
    const availableResources = resources.filter((resource) => {
      return educationTypeByKoreanName[resource.education_type]
        && isEducationResourceForDate(resource, job.work_date)
        && new Date(resource.created_at).getTime() <= dateEnd;
    });

    const missingCount = availableResources.reduce((count, resource) => {
      const type = educationTypeByKoreanName[resource.education_type];
      if (!type) return count;
      const periodStart = educationPeriodStart(type, job.work_date);
      const key = `${job.employee_id}\u0000${resource.title}\u0000${resource.education_type}`;
      const completedInPeriod = (completionDatesByResource.get(key) ?? []).some((workDate) => {
        if (type === "other") return true;
        return workDate >= periodStart && workDate <= job.work_date;
      });
      return count + (completedInPeriod ? 0 : 1);
    }, 0);

    return [job.work_record_id, missingCount] as const;
  }));
}

async function finishReminderJob(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  job: EducationReminderJob,
  status: "sent" | "skipped",
) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("education_reminder_jobs")
    .update({
      status,
      locked_until: null,
      sent_at: status === "sent" ? now : null,
      finished_at: now,
      last_error: null,
      updated_at: now,
    })
    .eq("work_record_id", job.work_record_id)
    .eq("status", "processing")
    .eq("attempts", job.attempts)
    .select("work_record_id");

  if (error) throw new Error(error.message);
  // A concurrent checkout may already have cancelled this job.
}

async function retryReminderJob(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  job: EducationReminderJob,
  reason: string,
) {
  const now = new Date();
  const isTerminalFailure = job.attempts >= reminderJobRetryLimit;
  const { error } = await supabase
    .from("education_reminder_jobs")
    .update({
      status: isTerminalFailure ? "failed" : "pending",
      next_attempt_at: new Date(now.getTime() + reminderJobRetryDelayMs).toISOString(),
      locked_until: null,
      finished_at: isTerminalFailure ? now.toISOString() : null,
      last_error: reason.slice(0, 1000),
      updated_at: now.toISOString(),
    })
    .eq("work_record_id", job.work_record_id)
    .eq("status", "processing")
    .eq("attempts", job.attempts)
    .select("work_record_id");

  if (error) throw new Error(error.message);
  // Do not restore a job cancelled while it was being processed.
}

async function loadEducationReminderTargets(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  jobs: EducationReminderTarget[],
) {
  if (jobs.length === 0) return { employees: [] as EmployeeRow[], missingCounts: new Map<string, number>() };
  const employeeIds = [...new Set(jobs.map((job) => job.employee_id))];
  const [employeesResult, resourceRows, completionRows] = await Promise.all([
    supabase.from("employees").select("id, name, is_retired").in("id", employeeIds),
    readAllEducationRows<EducationResourceSnapshot>((from, to) => supabase
      .from("education_resources")
      .select("id,title,created_at,education_type,startdate,enddate")
      .order("title").order("id").range(from, to)),
    (async () => {
      const relevantTypes = ["일일", "월간", "분기", "반기"] as const;
      const minimumWorkDate = jobs.reduce((minimum, job) => {
        return relevantTypes.reduce((dateMinimum, type) => {
          const periodStart = educationPeriodStart(educationTypeByKoreanName[type], job.work_date);
          return periodStart < dateMinimum ? periodStart : dateMinimum;
        }, minimum);
      }, jobs[0].work_date);
      const maximumWorkDate = jobs.reduce((maximum, job) => job.work_date > maximum ? job.work_date : maximum, jobs[0].work_date);

      return readAllEducationRows<EducationCompletionSnapshot>((from, to) => supabase
        .from("education_completions")
        .select("id,employee_id,title,work_date,education_type")
        .in("employee_id", employeeIds)
        .or(`education_type.eq.기타,and(work_date.gte.${minimumWorkDate},work_date.lte.${maximumWorkDate})`)
        .order("employee_id").order("work_date").order("id").range(from, to));
    })(),
  ]);

  if (employeesResult.error) throw new Error(employeesResult.error.message);
  return {
    employees: (employeesResult.data ?? []) as EmployeeRow[],
    missingCounts: getMissingEducationCounts(jobs, resourceRows, completionRows),
  };
}

function attendanceReminderPayload(employeeName: string, missingCount: number) {
  return {
    title: "안전교육 이수 독려 알림",
    ...notificationBranding,
    body: `${employeeName} 님 ${missingCount}건의 교육을 이수해주세요.`,
    data: { url: educationReminderUrl },
  };
}

// Recheck the exact claimed shift immediately before contacting a push provider.
async function isAttendanceReminderStillActive(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  job: EducationReminderJob,
) {
  const { data, error } = await supabase
    .from("education_reminder_jobs")
    .select("work_record_id, work_record!inner(work_intime, work_outtime)")
    .eq("work_record_id", job.work_record_id)
    .eq("status", "processing")
    .eq("attempts", job.attempts)
    .eq("employee_id", job.employee_id)
    .not("work_record.work_intime", "is", null)
    .is("work_record.work_outtime", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

/** Process attendance reminders whose configured waiting period has passed. */
export async function processDueEducationReminderJobs(): Promise<EducationReminderResult> {

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("claim_due_education_reminder_jobs", {
    p_batch_size: reminderJobBatchSize,
  });
  if (error) throw new Error(error.message);

  const jobs = (data ?? []) as EducationReminderJob[];
  const emptyResult: EducationReminderResult = {
    success: true,
    successCount: 0,
    failedCount: 0,
    unregisteredCount: 0,
    notifiedEmployees: [],
    notifiedEmployeeIds: [],
    unregisteredEmployees: [],
    unregisteredEmployeeIds: [],
    failedEmployees: [],
  };
  if (jobs.length === 0) return emptyResult;

  const { employees, missingCounts } = await loadEducationReminderTargets(supabase, jobs).catch(async (error) => {
    const reason = error instanceof Error ? error.message : "교육이수 자료 조회에 실패했습니다.";
    await Promise.allSettled(jobs.map((job) => retryReminderJob(supabase, job, reason)));
    throw new Error(reason);
  });

  const employeesById = new Map(employees.map((employee) => [employee.id, employee]));
  const targetJobs = jobs.filter((job) => {
    const employee = employeesById.get(job.employee_id);
    return Boolean(employee && !employee.is_retired && (missingCounts.get(job.work_record_id) ?? 0) > 0);
  });

  const targetEmployeeIds = [...new Set(targetJobs.map((job) => job.employee_id))];
  let subscriptions: PushSubscriptionRow[] = [];
  if (targetEmployeeIds.length > 0) {
    const subscriptionsResult = await supabase
      .from("push_subscriptions")
      .select("employee_id, endpoint, p256dh, auth")
      .in("employee_id", targetEmployeeIds);

    if (subscriptionsResult.error) {
      await Promise.allSettled(jobs.map((job) => retryReminderJob(supabase, job, subscriptionsResult.error!.message)));
      throw new Error(subscriptionsResult.error.message);
    }
    subscriptions = (subscriptionsResult.data ?? []) as PushSubscriptionRow[];
  }

  const subscriptionsByEmployeeId = new Map<string, PushSubscriptionRow[]>();
  subscriptions.forEach((subscription) => {
    const list = subscriptionsByEmployeeId.get(subscription.employee_id) ?? [];
    list.push(subscription);
    subscriptionsByEmployeeId.set(subscription.employee_id, list);
  });

  const result: EducationReminderResult = {
    ...emptyResult,
    failedCount: 0,
    unregisteredCount: 0,
    notifiedEmployees: [],
    notifiedEmployeeIds: [],
    unregisteredEmployees: [],
    unregisteredEmployeeIds: [],
    failedEmployees: [],
  };
  const notifiedEmployeeNames = new Set<string>();
  const notifiedEmployeeIdSet = new Set<string>();
  const unregisteredEmployeeNames = new Set<string>();
  const unregisteredEmployeeIdSet = new Set<string>();
  const deleteSubscriptionEndpoints = new Set<string>();

  await Promise.all(jobs.map(async (job) => {
    const employee = employeesById.get(job.employee_id);
    const missingCount = missingCounts.get(job.work_record_id) ?? 0;
    if (!employee || employee.is_retired || missingCount === 0) {
      await finishReminderJob(supabase, job, "skipped");
      return;
    }

    if (!await isAttendanceReminderStillActive(supabase, job)) {
      await finishReminderJob(supabase, job, "skipped");
      return;
    }

    const employeeSubscriptions = subscriptionsByEmployeeId.get(job.employee_id) ?? [];
    if (employeeSubscriptions.length === 0) {
      const reason = "등록된 푸시 구독정보가 없습니다.";
      result.unregisteredCount++;
      unregisteredEmployeeNames.add(employee.name);
      unregisteredEmployeeIdSet.add(employee.id);
      result.failedEmployees.push({ employeeId: employee.id, employeeName: employee.name, reason });
      result.failedCount++;
      await retryReminderJob(supabase, job, reason);
      return;
    }

    const payload = attendanceReminderPayload(employee.name, missingCount);

    let succeeded = false;
    let lastErrorReason = "";
    let cancelled = false;
    for (const subscription of employeeSubscriptions) {
      if (!await isAttendanceReminderStillActive(supabase, job)) {
        cancelled = true;
        break;
      }
      try {
        await sendEducationPush(supabase, subscription, payload, `attendance:${job.work_record_id}:${job.due_at}`);
        result.successCount++;
        succeeded = true;
      } catch (pushError) {
        result.failedCount++;
        const reason = getErrorReason(pushError);
        lastErrorReason = reason;
        if (reason.includes("HTTP 410") || reason.includes("HTTP 404")) {
          deleteSubscriptionEndpoints.add(subscription.endpoint);
        }
      }
    }

    if (cancelled && !succeeded) {
      await finishReminderJob(supabase, job, "skipped");
      return;
    }

    if (succeeded) {
      notifiedEmployeeNames.add(employee.name);
      notifiedEmployeeIdSet.add(employee.id);
      await finishReminderJob(supabase, job, "sent");
    } else {
      result.failedEmployees.push({
        employeeId: employee.id,
        employeeName: employee.name,
        reason: lastErrorReason || "기기 전송 실패",
      });
      await retryReminderJob(supabase, job, lastErrorReason || "기기 전송 실패");
    }
  }));

  if (deleteSubscriptionEndpoints.size > 0) {
    const { error: deleteError } = await supabase
      .from("push_subscriptions")
      .delete()
      .in("endpoint", [...deleteSubscriptionEndpoints]);
    if (deleteError) console.error("Failed to delete expired push subscriptions:", deleteError);
  }

  result.notifiedEmployees = [...notifiedEmployeeNames];
  result.notifiedEmployeeIds = [...notifiedEmployeeIdSet];
  result.unregisteredEmployees = [...unregisteredEmployeeNames];
  result.unregisteredEmployeeIds = [...unregisteredEmployeeIdSet];
  result.unregisteredCount = unregisteredEmployeeIdSet.size;
  return result;
}

function sendEducationPush(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  subscription: PushSubscriptionRow,
  payload: { title: string; body: string; data: { url: string } },
  eventKey: string,
) {
  if (subscription.endpoint.startsWith("apns:")) {
    return sendCountedEducationApns(supabase, subscription.employee_id, subscription.endpoint, eventKey, payload);
  }
  configureWebPush();
  return webpush.sendNotification({
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  }, JSON.stringify(payload));
}

type MonthEndReminderJob = {
  month_end: string;
  employee_id: string;
  missing_count: number;
  attempts: number;
};

export async function processMonthEndEducationReminders() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("claim_month_end_education_reminder_jobs");
  if (error) throw new Error(error.message);
  const jobs = (data ?? []) as MonthEndReminderJob[];
  const result = { sent: 0, skipped: 0, retried: 0, failed: 0 };

  const outcomes = await Promise.allSettled(jobs.map(async (job) => {
    let status = "skipped";
    let lastError: string | null = null;

    if (job.missing_count > 0) {
      const { data: subscriptions, error: lookupError } = await supabase
        .from("push_subscriptions")
        .select("employee_id, endpoint, p256dh, auth")
        .eq("employee_id", job.employee_id);

      const payload = {
        title: "[월말알림] 안전교육 이수 독려 알림",
        ...notificationBranding,
        body: `이번 달 마감되는 안전교육 중 미이수 교육이 ${job.missing_count}건 있습니다. 안전교육 화면에서 확인해 주세요.`,
        data: { url: educationReminderUrl },
      };

      const expiredEndpoints: string[] = [];
      const pushes = await Promise.allSettled(
        ((subscriptions ?? []) as PushSubscriptionRow[]).map(async (subscription) => {
          try {
            await sendEducationPush(supabase, { ...subscription, employee_id: job.employee_id }, payload, `month-end:${job.month_end}`);
          } catch (error) {
            const reason = getErrorReason(error);
            if (reason.includes("HTTP 410") || reason.includes("HTTP 404")) {
              expiredEndpoints.push(subscription.endpoint);
            }
            throw new Error(reason);
          }
        }),
      );

      if (pushes.some((push) => push.status === "fulfilled")) {
        status = "sent";
      } else {
        const failure = pushes.find((push) => push.status === "rejected");
        lastError = lookupError?.message ?? failure?.reason.message ?? "등록된 푸시 구독이 없습니다.";
        status = job.attempts >= reminderJobRetryLimit ? "failed" : "pending";
      }

      if (expiredEndpoints.length > 0) {
        const { error: deleteError } = await supabase
          .from("push_subscriptions").delete().in("endpoint", expiredEndpoints);
        if (deleteError) console.error("Failed to delete expired push subscriptions:", deleteError);
      }
    }

    const { data: updated, error: updateError } = await supabase
      .from("month_end_education_reminder_jobs")
      .update({
        status,
        locked_until: null,
        sent_at: status === "sent" ? new Date().toISOString() : null,
        last_error: lastError?.slice(0, 1000) ?? null,
        next_attempt_at: new Date(Date.now() + reminderJobRetryDelayMs).toISOString(),
      })
      .eq("month_end", job.month_end)
      .eq("employee_id", job.employee_id)
      .eq("status", "processing")
      .eq("attempts", job.attempts)
      .select("employee_id");
    if (updateError) throw new Error(updateError.message);
    if (!updated?.length) throw new Error("월말 교육알림 작업 상태를 저장하지 못했습니다.");
    if (status === "pending") return "retried" as const;
    return status as "sent" | "skipped" | "failed";
  }));

  for (const outcome of outcomes) {
    if (outcome.status === "rejected") throw outcome.reason;
    result[outcome.value]++;
  }
  return result;
}
