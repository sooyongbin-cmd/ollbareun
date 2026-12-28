import { authenticateGuard } from "@/lib/phase1-data";
import { after } from "next/server";
import { cleanupExpiredGuardAuthSessions, createGuardAuthSession } from "@/lib/guard-auth-session";

export async function POST(request: Request) {
  let body: { name: unknown; phone: unknown } = { name: undefined, phone: undefined };

  try {
    body = await request.json();
    const session = await authenticateGuard(body);
    const auth = await createGuardAuthSession(session.employee.id);
    try {
      after(async () => {
        try {
          await cleanupExpiredGuardAuthSessions();
        } catch {
          console.warn("만료된 근무자 세션 정리에 실패했습니다.");
        }
      });
    } catch {
      // Registration of optional housekeeping must not turn valid credentials
      // and a newly-created session into a failed login.
      console.warn("근무자 세션 정리 작업을 예약하지 못했습니다.");
    }
    return Response.json(
      session,
      { headers: { "Set-Cookie": auth.setCookie } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "경비원 인증에 실패했습니다.";

    return Response.json(
      { error: message },
      { status: 401 },
    );
  }
}
