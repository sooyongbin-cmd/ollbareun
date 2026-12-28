import { guardAuthErrorStatus, requireGuardSessionEmployee } from "@/lib/guard-auth-session";
import { loadGuardInspectionList } from "@/lib/guard-inspection-list";
import { loadGuardSessionByEmployee } from "@/lib/phase1-data";

export async function GET(request: Request) {
  try {
    const employee = await requireGuardSessionEmployee(request);
    if (employee.role !== "경비원" && employee.role !== "미화원") {
      return Response.json({ error: "점검 목록 조회 권한이 없습니다." }, { status: 403 });
    }

    // Reuse the verified employee row and the existing selected-shift logic,
    // including assignments ending today but starting on a previous day.
    const session = await loadGuardSessionByEmployee(employee);
    const worksiteId = session.worksite?.id;
    const requestedWorksiteId = new URL(request.url).searchParams.get("worksiteId");
    if (!session.assignment || !worksiteId || (requestedWorksiteId && requestedWorksiteId !== worksiteId)) {
      return Response.json({ error: "배정된 근무지의 점검 목록만 조회할 수 있습니다." }, { status: 403 });
    }

    const list = await loadGuardInspectionList(employee.id, worksiteId);
    return Response.json(list, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "현장 점검 목록을 불러오지 못했습니다." },
      { status: guardAuthErrorStatus(error, 400) },
    );
  }
}
