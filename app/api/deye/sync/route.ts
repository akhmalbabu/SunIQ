import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { syncDeyeData } from "@/lib/deye-service";
import { translateDeyeError } from "@/lib/error-translator";

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json().catch(() => ({}))) as { backfill?: boolean };
    const config = await prisma.plantConfig.findUnique({
      where: { userId: auth.user.id },
    });

    if (!config || (!config.deyeAccessToken && !config.deyeAccount)) {
      return NextResponse.json(
        {
          success: false,
          message: "Sign in with your Deye Cloud account in Settings first.",
          translatedError: translateDeyeError(
            "NOT_SIGNED_IN",
            "Sign in with your Deye Cloud India account in Settings to sync inverter data.",
            "sync"
          ),
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const result = await syncDeyeData(auth.user.id, {
      backfill: Boolean(body.backfill),
    });
    return NextResponse.json(result, {
      status: result.success ? 200 : 400,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Deye sync route error:", error);
    return NextResponse.json(
      { success: false, message: "Sync failed unexpectedly." },
      { status: 500 }
    );
  }
}
