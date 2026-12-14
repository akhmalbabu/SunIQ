import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getCompleteDashboardSnapshot } from "@/lib/dashboard-service";
import { syncDeyeData } from "@/lib/deye-service";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const date = request.nextUrl.searchParams.get("date");

    if (refresh) {
      const cfg = await prisma.plantConfig.findUnique({
        where: { userId: auth.user.id },
      });
      if (cfg && (cfg.deyeAccessToken || cfg.deyeAccount)) {
        await syncDeyeData(auth.user.id, { backfill: false });
      }
    }

    const snapshot = await getCompleteDashboardSnapshot({
      userId: auth.user.id,
      date,
      forceWeatherRefresh: refresh,
    });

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
