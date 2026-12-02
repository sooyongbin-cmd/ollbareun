import { getManagerUser } from "@/lib/manager-auth";
import { educationToday } from "@/lib/education-periods";
import { sendEducationReminderNotifications } from "@/lib/education-reminder-notifications";

export async function POST(request: Request) {
  try {
    if (!(await getManagerUser())) return Response.json({ error: "관리자 인증이 필요합니다." }, { status: 401 });
    const body = await request.json().catch(() => null);
    const workDate = educationToday();
    if (body?.workDate !== workDate) {
      return Response.json({ error: "근무일을 오늘로 조회한 후 교육알림 처리해주세요." }, { status: 400 });
    }
    if (!Array.isArray(body.employeeIds) || body.employeeIds.some((id: unknown) =>
      typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
      return Response.json({ error: "조회 목록의 직원 정보를 확인하세요." }, { status: 400 });
    }

    const employeeIds = [...new Set<string>(body.employeeIds)];
    const result = await sendEducationReminderNotifications({ workDate, employeeIds });
    return Response.json(result);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "교육알림 전송 중 오류가 발생했습니다." },
      { status: 500 },
    );
  }
}
