export const dynamic = "force-dynamic";

export function GET() {
  // The worker iOS app already uses these identifiers for native push.
  const teamId = process.env.APNS_TEAM_ID?.trim();
  const bundleId = process.env.APNS_BUNDLE_ID?.trim() || "com.olbareum.worker";

  if (!teamId || !/^[A-Z0-9]{10}$/.test(teamId) || !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(bundleId)) {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  return Response.json({
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${bundleId}`],
          // Match the URL written to patrol tags without discarding its site query.
          components: [{ "/": "/guard/main/inspection-nfc" }],
        },
      ],
    },
  });
}
