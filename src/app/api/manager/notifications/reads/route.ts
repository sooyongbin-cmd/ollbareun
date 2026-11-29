import { getManagerUser } from "@/lib/manager-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  const manager = await getManagerUser();
  if (!manager) return Response.json({ error: "관리자 인증이 필요합니다." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const paths = body?.paths;
  if (!Array.isArray(paths) || paths.length > 100 || paths.some(path =>
    typeof path !== "string" || !/^\/manager\/(?:leave|inspection\/special-remarks)\/[a-zA-Z0-9_-]{1,100}$/.test(path))) {
    return Response.json({ error: "알림 경로를 확인하세요." }, { status: 400 });
  }
  const reads = getSupabaseAdmin().from("manager_notification_reads");
  if (body.action === "read" && paths.length === 1) {
    const { error } = await reads.upsert({ manager_id: manager.id, detail_path: paths[0] },
      { onConflict: "manager_id,detail_path", ignoreDuplicates: true });
    return new Response(null, { status: error ? 500 : 204 });
  }
  if (body.action !== "lookup") return new Response(null, { status: 400 });
  const { data, error } = await reads.select("detail_path").eq("manager_id", manager.id).in("detail_path", paths);
  if (error) return new Response(null, { status: 500 });
  return Response.json({ paths: data.map(row => row.detail_path) });
}
