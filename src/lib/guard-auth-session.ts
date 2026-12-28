import { createHash, randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { loadGuardSessionByEmployeeId, type EmployeeRow } from "@/lib/phase1-data";

const COOKIE_NAME = "ollbareun_guard_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export class GuardAuthenticationError extends Error {
  status = 401;

  constructor(message = "근무자 인증이 필요합니다.") {
    super(message);
    this.name = "GuardAuthenticationError";
  }
}

export class GuardAuthorizationError extends Error {
  status = 403;

  constructor(message = "요청 권한이 없습니다.") {
    super(message);
    this.name = "GuardAuthorizationError";
  }
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function cookie(token: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request: Request) {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const entry = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`));
  return entry?.slice(COOKIE_NAME.length + 1) || null;
}

export async function createGuardAuthSession(employeeId: string) {
  const token = randomBytes(32).toString("base64url");
  const admin = getSupabaseAdmin();
  const { error } = await admin.from("guard_auth_sessions").insert({
    employee_id: employeeId,
    token_hash: hashToken(token),
    expires_at: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  });
  if (error) throw new Error(error.message || "근무자 세션을 생성하지 못했습니다.");
  return { token, setCookie: cookie(token, SESSION_TTL_SECONDS) };
}

// Cleanup is housekeeping: expired/revoked sessions are already rejected by
// every authenticated request. Do not put this delete on the login critical path.
export async function cleanupExpiredGuardAuthSessions() {
  const { error } = await getSupabaseAdmin()
    .from("guard_auth_sessions")
    .delete()
    .or(`expires_at.lte.${new Date().toISOString()},revoked_at.not.is.null`);
  if (error) throw new Error("만료된 근무자 세션을 정리하지 못했습니다.");
}

// Only call after a successful, server-authorized worker clock-in.
export async function renewGuardAuthSessionAfterClockIn(request: Request, employeeId: string) {
  const token = readCookie(request);
  if (!token) return null;

  const now = Date.now();
  const { data, error } = await getSupabaseAdmin()
    .from("guard_auth_sessions")
    .update({ expires_at: new Date(now + SESSION_TTL_SECONDS * 1000).toISOString() })
    .eq("token_hash", hashToken(token))
    .eq("employee_id", employeeId)
    .is("revoked_at", null)
    .gt("expires_at", new Date(now).toISOString())
    .select("id")
    .abortSignal(AbortSignal.timeout(5000))
    .maybeSingle();

  if (error) throw new Error("근무자 세션 유효기간을 갱신하지 못했습니다.");
  // If the session has expired, been revoked or no longer belongs to this
  // employee, the conditional update affects no rows. Never revive it.
  return data ? cookie(token, SESSION_TTL_SECONDS) : null;
}

// Only the session endpoint needs the complete employee row. Other endpoints
// retain their original four-column identity check.
async function readAuthorizedGuardEmployee(request: Request, claimedEmployeeId: unknown, fullRow: boolean) {
  const token = readCookie(request);
  if (!token) throw new GuardAuthenticationError();

  const admin = getSupabaseAdmin();
  const { data: session, error: sessionError } = await admin
    .from("guard_auth_sessions")
    .select("employee_id")
    .eq("token_hash", hashToken(token))
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (sessionError) throw new Error(sessionError.message || "근무자 세션을 확인하지 못했습니다.");
  if (!session) throw new GuardAuthenticationError("로그인이 만료되었습니다. 다시 로그인해 주세요.");
  if (typeof claimedEmployeeId === "string" && claimedEmployeeId !== session.employee_id) {
    throw new GuardAuthorizationError("로그인한 근무자 정보와 요청 정보가 일치하지 않습니다.");
  }

  const { data: employee, error: employeeError } = fullRow
    ? await admin.from("employees").select("*").eq("id", session.employee_id).maybeSingle()
    : await admin.from("employees").select("id,name,role,is_retired").eq("id", session.employee_id).maybeSingle();
  if (employeeError) throw new Error(employeeError.message || "근무자 상태를 확인하지 못했습니다.");
  if (!employee || employee.is_retired) throw new GuardAuthorizationError("퇴직 처리된 계정은 이용할 수 없습니다.");
  return employee;
}

export async function requireGuardEmployee(request: Request, claimedEmployeeId?: unknown) {
  return await readAuthorizedGuardEmployee(request, claimedEmployeeId, false) as Pick<EmployeeRow, "id" | "name" | "role" | "is_retired">;
}

export async function requireGuardSessionEmployee(request: Request) {
  return await readAuthorizedGuardEmployee(request, undefined, true) as EmployeeRow;
}

export async function requireGuardWorksite(request: Request, claimedEmployeeId?: unknown) {
  const employee = await requireGuardEmployee(request, claimedEmployeeId);
  const session = await loadGuardSessionByEmployeeId(employee.id);
  if (!session.assignment || !session.worksite) {
    throw new GuardAuthorizationError("현재 배정된 근무지가 없어 업무 보고를 등록할 수 없습니다.");
  }
  return { employee, worksite: session.worksite };
}

export async function revokeGuardAuthSession(request: Request) {
  const token = readCookie(request);
  if (token) {
    const { error } = await getSupabaseAdmin()
      .from("guard_auth_sessions")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", hashToken(token))
      .is("revoked_at", null);
    if (error) throw new Error(error.message || "로그아웃 처리에 실패했습니다.");
  }
}

export function clearGuardAuthCookie() {
  return cookie("", 0);
}

export function guardAuthErrorStatus(error: unknown, fallback = 500) {
  if (error instanceof GuardAuthenticationError || error instanceof GuardAuthorizationError) return error.status;
  return fallback;
}
