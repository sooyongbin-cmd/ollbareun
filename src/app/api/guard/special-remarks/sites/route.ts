import { guardAuthErrorStatus, requireGuardSessionEmployee } from "@/lib/guard-auth-session";
import { compareInspectionSites } from "@/lib/inspection";
import { loadGuardSessionByEmployee } from "@/lib/phase1-data";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const noStore = { "Cache-Control": "no-store" };

// The report form needs only the names and IDs of the worker's selectable
// inspection sites. Do not load today's patrol history or other worksites.
export async function GET(request: Request) {
  try {
    const employee = await requireGuardSessionEmployee(request);
    const session = await loadGuardSessionByEmployee(employee);
    const worksiteId = session.worksite?.id;
    const requestedWorksiteId = new URL(request.url).searchParams.get("worksiteId") ?? "";
    if (!session.assignment || !worksiteId || (requestedWorksiteId && requestedWorksiteId !== worksiteId)) {
      return Response.json({ error: "배정된 근무지의 점검 목록만 조회할 수 있습니다." }, { status: 403, headers: noStore });
    }
    if (employee.role !== "경비원" && employee.role !== "미화원") {
      return Response.json({ error: "점검 목록 조회 권한이 없습니다." }, { status: 403, headers: noStore });
    }
    const { data, error } = await getSupabaseAdmin()
      .from("inspection_sites")
      .select("id,name,sort_order")
      .eq("worksite_id", worksiteId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const sites = (data ?? [])
      .sort(compareInspectionSites)
      .map(({ id, name }) => ({ id, name }));
    return Response.json({ sites }, { headers: noStore });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "점검지 목록을 불러오지 못했습니다." },
      { status: guardAuthErrorStatus(error, 400), headers: noStore },
    );
  }
}
