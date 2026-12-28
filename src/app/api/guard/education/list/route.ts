import { guardAuthErrorStatus, requireGuardEmployee } from "@/lib/guard-auth-session";
import { guardEducationListForWorkDate } from "@/lib/education-completions";

export async function GET(request: Request) {
  try {
    const employee = await requireGuardEmployee(request);
    const workDate = new URL(request.url).searchParams.get("workDate") ?? "";
    return Response.json(await guardEducationListForWorkDate(employee.id, workDate), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "안전교육 목록을 불러오지 못했습니다." },
      { status: guardAuthErrorStatus(error), headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
