import { NextRequest, NextResponse, after, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { getCompleteDashboardSnapshot } from "@/lib/dashboard-service";
import { syncDeyeData, syncDeyeDataInBackground } from "@/lib/deye-service";
import { refreshWeatherCacheInBackground } from "@/lib/weather-service";

const BG_STALE_MS = 3 * 60 * 1000;

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const date = request.nextUrl.searchParams.get("date");
    const hasDeyeCreds = Boolean(
      auth.config.deyeAccessToken || auth.config.deyeAccount
    );

    let activeConfig = auth.config;
    if (refresh && hasDeyeCreds) {
      await syncDeyeData(auth.user.id, { backfill: false });
      activeConfig = { ...auth.config, lastSyncedAt: new Date() };
    }

    let weatherStale = false;
    const snapshot = await getCompleteDashboardSnapshot({
      userId: auth.user.id,
      date,
      forceWeatherRefresh: refresh,
      configOverride: refresh ? undefined : activeConfig,
      onWeatherStale: () => {
        weatherStale = true;
      },
    });

    if (!refresh) {
      const deyeStale =
        hasDeyeCreds &&
        (!auth.config.lastSyncedAt ||
          Date.now() - auth.config.lastSyncedAt.getTime() >= BG_STALE_MS);

      if (weatherStale || deyeStale) {
        const userId = auth.user.id;
        const cfgSnapshot = auth.config;
        after(async () => {
          await Promise.all([
            weatherStale
              ? refreshWeatherCacheInBackground(cfgSnapshot)
              : Promise.resolve(),
            deyeStale ? syncDeyeDataInBackground(userId) : Promise.resolve(),
          ]);
        });
      }
    }

    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Dashboard API error:", error);
    return NextResponse.json(
      { error: "Unable to load solar monitoring data." },
      { status: 500 }
    );
  }
}
