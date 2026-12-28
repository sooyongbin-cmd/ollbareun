import { clockIn } from "@/lib/phase1-data";
import { guardAuthErrorStatus, renewGuardAuthSessionAfterClockIn, requireGuardEmployee } from "@/lib/guard-auth-session";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const employee = await requireGuardEmployee(request, body.employeeId);
    const attendance = await clockIn({ ...body, employeeId: employee.id });

    let setCookie: string | null = null;
    try {
      setCookie = await renewGuardAuthSessionAfterClockIn(request, employee.id);
    } catch {
      // The attendance record has already been committed. A renewal failure
      // must not turn a successful clock-in into a failed one or invite a retry.
      console.warn("출근 처리 후 근무자 세션 유효기간 갱신에 실패했습니다.");
    }

    return Response.json(
      { attendance },
      setCookie ? { headers: { "Set-Cookie": setCookie } } : undefined,
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "출근 처리에 실패했습니다." },
      { status: guardAuthErrorStatus(error, 400) },
    );
  }
}
