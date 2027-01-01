import { sign } from "node:crypto";
import { connect, type ClientHttp2Session } from "node:http2";

const endpointPattern = /^apns:(development|production):((?:[a-f0-9]{2}){16,255})$/;
let providerToken: { value: string; issuedAt: number } | undefined;

export function getWorkerApnsEndpoint(token: unknown, environment: unknown) {
  if (typeof token !== "string" || (environment !== "development" && environment !== "production")) return null;
  const endpoint = `apns:${environment}:${token.toLowerCase()}`;
  return endpointPattern.test(endpoint) ? endpoint : null;
}

function authorization() {
  const now = Math.floor(Date.now() / 1000);
  if (providerToken && now - providerToken.issuedAt < 3000) return providerToken.value;

  const { APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY } = process.env;
  if (!APNS_TEAM_ID || !APNS_KEY_ID || !APNS_PRIVATE_KEY) throw new Error("APNs 서버 키가 구성되지 않았습니다.");

  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = `${encode({ alg: "ES256", kid: APNS_KEY_ID })}.${encode({ iss: APNS_TEAM_ID, iat: now })}`;
  const signature = sign("sha256", Buffer.from(claims), {
    key: APNS_PRIVATE_KEY.replace(/\\n/g, "\n"),
    dsaEncoding: "ieee-p1363",
  });
  providerToken = { value: `${claims}.${signature.toString("base64url")}`, issuedAt: now };
  return providerToken.value;
}

const sessions = new Map<string, ClientHttp2Session>();

function connection(host: string) {
  const active = sessions.get(host);
  if (active && !active.closed && !active.destroyed) return active;

  const session = connect(host);
  sessions.set(host, session);
  session.unref();
  session.setTimeout(30_000, () => session.close());
  session.on("error", () => session.destroy());
  session.on("close", () => {
    if (sessions.get(host) === session) sessions.delete(host);
  });
  return session;
}

type ApnsPayload = { aps: { alert?: { title: string; body: string }; sound?: string; badge: number }; educationReminder?: true };

export function workerEducationApnsPayload(alert: { title: string; body: string }, badge: number): ApnsPayload {
  return { aps: { alert: { title: alert.title, body: alert.body }, sound: "default", badge }, educationReminder: true };
}

export function sendWorkerEducationApns(endpoint: string, alert: { title: string; body: string }, badge = 1) {
  return sendWorkerApns(endpoint, workerEducationApnsPayload(alert, badge));
}

// A badge-only update does not create another education reminder or play a sound.
export function sendWorkerEducationBadge(endpoint: string, badge: number) {
  return sendWorkerApns(endpoint, { aps: { badge } }, true);
}

async function sendWorkerApns(endpoint: string, payload: ApnsPayload, badgeOnly = false) {
  const destination = endpointPattern.exec(endpoint);
  if (!destination) throw new Error("APNs 기기 토큰이 올바르지 않습니다.");

  const [, environment, token] = destination;
  const bearer = authorization();
  const host = environment === "production" ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com";
  await new Promise<void>((resolve, reject) => {
    const request = connection(host).request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${bearer}`,
      "apns-topic": process.env.APNS_BUNDLE_ID || "com.olbareum.worker",
      "apns-push-type": "alert",
      "apns-expiration": badgeOnly ? "0" : String(Math.floor(Date.now() / 1000) + 86400),
      "content-type": "application/json",
    });
    let status: number | undefined;
    let body = "";
    request.setEncoding("utf8");
    request.on("response", (headers) => { status = headers[":status"]; });
    request.on("data", (chunk: string) => { body += chunk; });
    request.on("error", reject);
    request.on("end", () => {
      if (status === 200) {
        resolve();
      } else if (status === 410 && body.includes('"Unregistered"')) {
        reject(Object.assign(new Error("APNs 기기 토큰이 만료되었습니다."), { statusCode: 410 }));
      } else {
        reject(new Error(`APNs 전송 실패 (${status ?? "응답 없음"}): ${body}`));
      }
    });
    request.on("close", () => reject(new Error("APNs 연결이 종료되었습니다.")));
    request.setTimeout(8000, () => request.destroy(new Error("APNs 응답 시간이 초과되었습니다.")));
    request.end(JSON.stringify(payload));
  });
}
