import { guardAuthErrorStatus, requireGuardEmployee } from "@/lib/guard-auth-session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { acknowledgeWorkerEducationNotifications } from "@/lib/worker-education-badges";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (typeof body?.employeeId !== "string" || !body.employeeId) {
      return Response.json({ error: "근무자 정보가 필요합니다." }, { status: 400 });
    }
    const employee = await requireGuardEmployee(request, body.employeeId);
    await acknowledgeWorkerEducationNotifications(getSupabaseAdmin(), employee.id);
    return Response.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: "알림 확인 상태를 갱신하지 못했습니다." }, { status: guardAuthErrorStatus(error) });
  }
}
