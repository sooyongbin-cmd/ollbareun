import { guardAuthErrorStatus, requireGuardSessionEmployee } from "@/lib/guard-auth-session";
import { loadGuardSessionByEmployee } from "@/lib/phase1-data";

export async function GET(request: Request) {
  try {
    const employee = await requireGuardSessionEmployee(request);
    const session = await loadGuardSessionByEmployee(employee);
    return Response.json({ session });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "근무자 세션을 확인하지 못했습니다." },
      { status: guardAuthErrorStatus(error) },
    );
  }
}
