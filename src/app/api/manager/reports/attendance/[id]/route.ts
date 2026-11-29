import { getManagerUser } from "@/lib/manager-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { attendanceEducationStatus, markAttendanceEducationCompletions } from "@/lib/education-completions";
import { deleteAttendanceRecord, loadAttendanceRecord, updateAttendanceRecord } from "@/lib/manager-reports";
import { createLeave } from "@/lib/leave";
import { parseLeaveTypes } from "@/lib/leave-types";
import { getSystemConfigContent } from "@/lib/system-configs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, { params }: RouteContext) {
  try {
    const manager = await getManagerUser();
    if (!manager) {
      return Response.json({ error: "인증 정보가 올바르지 않습니다." }, { status: 401 });
    }

    const { id } = await params;
    const attendance = await loadAttendanceRecord(id, getSupabaseAdmin());
    const education = await attendanceEducationStatus(attendance.employeeId, attendance.workDate);
    return Response.json({ attendance, education });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "근태 기록을 불러오지 못했습니다." },
      { status: 404 },
    );
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const manager = await getManagerUser();
    if (!manager) {
      return Response.json({ error: "인증 정보가 올바르지 않습니다." }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return Response.json({ error: "저장할 내용을 확인하세요." }, { status: 400 });
    }
    if ("clearClock" in body) {
      const clock = body.clearClock;
      if (clock !== "in" && clock !== "out") {
        return Response.json({ error: "삭제할 출퇴근 항목을 확인하세요." }, { status: 400 });
      }
      const removingOut = clock === "out";
      const update = getSupabaseAdmin().from("work_record")
        .update(removingOut ? { work_outtime: null, outtime_status: "0" } : { work_intime: null, intime_status: "0" })
        .eq("id", id).neq("intime_status", "3").not("work_intime", "is", null);
      const guarded = removingOut ? update.not("work_outtime", "is", null) : update.is("work_outtime", null);
      const { data, error } = await guarded.select("id").maybeSingle();
      if (error) throw error;
      if (!data) return Response.json({ error: "근태 상태가 변경되었습니다. 다시 조회하세요." }, { status: 409 });
      return Response.json({ attendance: await loadAttendanceRecord(id, getSupabaseAdmin()) });
    }
    const educationResourceIds = body.educationResourceIds ?? [];
    if (!Array.isArray(educationResourceIds)
      || educationResourceIds.some((resourceId: unknown) => typeof resourceId !== "string")) {
      return Response.json({ error: "교육이수 항목을 확인하세요." }, { status: 400 });
    }
    if (body.leaveRequested !== undefined && typeof body.leaveRequested !== "boolean") {
      return Response.json({ error: "휴가신청 여부를 확인하세요." }, { status: 400 });
    }
    const leaveRequested = body.leaveRequested === true;
    if (leaveRequested && (typeof body.leaveType !== "string" || !body.leaveType.trim())) {
      return Response.json({ error: "등록된 휴가구분을 선택하세요." }, { status: 400 });
    }
    if (leaveRequested && (body.clockInDateTime || body.clockOutDateTime || educationResourceIds.length > 0)) {
      return Response.json({ error: "휴가신청은 출근·퇴근 처리 및 교육이수와 함께 할 수 없습니다." }, { status: 400 });
    }

    const hasAttendanceChanges = Boolean(body.clockInDateTime || body.clockOutDateTime);
    if (!hasAttendanceChanges && educationResourceIds.length === 0 && !leaveRequested) {
      return Response.json({ error: "저장할 내용이 없습니다." }, { status: 400 });
    }
    const attendanceContext = educationResourceIds.length || leaveRequested
      ? await loadAttendanceRecord(id, getSupabaseAdmin())
      : null;
    if (leaveRequested) {
      if ((body.startDate !== undefined && body.startDate !== attendanceContext!.workDate)
        || (body.endDate !== undefined && body.endDate !== attendanceContext!.workDate)) {
        return Response.json({ error: "휴가 신청일은 출근날짜와 같아야 합니다." }, { status: 400 });
      }
      const leaveTypes = parseLeaveTypes(await getSystemConfigContent("leave_code"));
      if (!leaveTypes.includes(body.leaveType)) {
        return Response.json({ error: "등록된 휴가구분을 선택하세요." }, { status: 400 });
      }
    }

    const attendance = hasAttendanceChanges
      ? await updateAttendanceRecord({
        recordId: id,
        clockInDateTime: body.clockInDateTime,
        clockOutDateTime: body.clockOutDateTime,
      })
      : undefined;
    const education = educationResourceIds.length
      ? await markAttendanceEducationCompletions({
        employeeId: attendanceContext!.employeeId,
        workDate: attendanceContext!.workDate,
        resourceIds: educationResourceIds,
      })
      : [];
    const leave = leaveRequested
      ? await createLeave({
        employeeId: attendanceContext!.employeeId,
        leaveType: body.leaveType,
        startDate: attendanceContext!.workDate,
        endDate: attendanceContext!.workDate,
      })
      : null;
    return Response.json({ ...(attendance ? { attendance } : {}), education, ...(leave ? { leave: { id: leave.id } } : {}) });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "근태 기록 수정에 실패했습니다." },
      { status: 400 },
    );
  }
}

export async function DELETE(_: Request, { params }: RouteContext) {
  try {
    const manager = await getManagerUser();
    if (!manager) {
      return Response.json({ error: "인증 정보가 올바르지 않습니다." }, { status: 401 });
    }

    const { id } = await params;
    await deleteAttendanceRecord(id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "근태 기록을 삭제하지 못했습니다." },
      { status: 400 },
    );
  }
}
