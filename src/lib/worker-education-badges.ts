import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendWorkerEducationApns, sendWorkerEducationBadge } from "./worker-apns";

type Admin = ReturnType<typeof getSupabaseAdmin>;
type Alert = { title: string; body: string };

async function badgeOperation(admin: Admin, employeeId: string, operation: "reserve" | "sent" | "failed" | "read", eventKey?: string) {
  const { data, error } = await admin.rpc("update_worker_education_badge", {
    p_employee_id: employeeId,
    p_operation: operation,
    p_event_key: eventKey ?? null,
  });
  if (error) throw new Error("교육 알림 배지 기록을 갱신하지 못했습니다.");
  if (typeof data !== "number" || !Number.isSafeInteger(data) || data < 0) {
    throw new Error("교육 알림 배지 개수가 올바르지 않습니다.");
  }
  return data;
}

/**
 * Count logical APNs notifications, not incomplete education resources.
 * A queued-job retry uses the same key; manual sends get independent keys.
 * During staged migration, a missing ledger must not block education pushes.
 */
export async function sendCountedEducationApns(
  admin: Admin, employeeId: string, endpoint: string, eventKey: string, alert: Alert,
) {
  let badge: number;
  try {
    badge = await badgeOperation(admin, employeeId, "reserve", eventKey);
  } catch (error) {
    console.error("Worker education badge unavailable; preserving push delivery", error);
    await sendWorkerEducationApns(endpoint, alert, 1);
    return;
  }

  try {
    await sendWorkerEducationApns(endpoint, alert, badge);
  } catch (error) {
    // Keep failed sends out of the unread count. Do not mask the actual push error.
    try {
      const current = await badgeOperation(admin, employeeId, "failed", eventKey);
      if (current !== badge) await sendWorkerEducationBadge(endpoint, current);
    } catch {
      // Preserve the original alert error; next successful send/read reconciles.
    }
    throw error;
  }

  // If a concurrent education-screen visit or another send changed the count
  // while APNs was accepting the alert, reconcile with the latest count.
  try {
    const current = await badgeOperation(admin, employeeId, "sent", eventKey);
    if (current !== badge) await sendWorkerEducationBadge(endpoint, current);
  } catch (error) {
    console.error("Worker education badge reconciliation failed", error);
  }
}

export async function acknowledgeWorkerEducationNotifications(admin: Admin, employeeId: string) {
  const { data, error } = await admin.from("push_subscriptions")
    .select("endpoint")
    .eq("employee_id", employeeId)
    .like("endpoint", "apns:%");
  if (error) throw new Error("아이폰 알림 기기를 확인하지 못했습니다.");
  // Do not mutate Android/Web Push read state.
  if (!data?.length) return;
  const badge = await badgeOperation(admin, employeeId, "read");
  await Promise.all(data.map(({ endpoint }) => sendWorkerEducationBadge(endpoint, badge)));
}
