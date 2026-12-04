import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("iOS patrol link association", () => {
  it("serves JSON for the patrol tag path only", async () => {
    vi.stubEnv("APNS_TEAM_ID", "AB12CD34EF");
    vi.stubEnv("APNS_BUNDLE_ID", "com.olbareum.worker.test");
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({
      applinks: {
        details: [{
          appIDs: ["AB12CD34EF.com.olbareum.worker.test"],
          components: [{ "/": "/guard/main/inspection-nfc" }],
        }],
      },
    });
  });

  it("uses the worker app's default bundle ID when none is configured", async () => {
    vi.stubEnv("APNS_TEAM_ID", "AB12CD34EF");
    vi.stubEnv("APNS_BUNDLE_ID", "");
    const body = await GET().json();
    expect(body.applinks.details[0].appIDs).toEqual(["AB12CD34EF.com.olbareum.worker"]);
  });

  it("does not publish a placeholder association when the Team ID is missing", () => {
    vi.stubEnv("APNS_TEAM_ID", "");
    const response = GET();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
