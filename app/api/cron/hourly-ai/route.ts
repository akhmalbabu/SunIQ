import { NextRequest, NextResponse, connection } from "next/server";
import { runAutonomousHourlyAnalysisAllUsers } from "@/lib/autonomous-hourly-ai";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const cronSecret = process.env.CRON_SECRET?.trim();
    if (cronSecret) {
      const authHeader = request.headers.get("authorization");
      const querySecret = request.nextUrl.searchParams.get("secret");
      if (authHeader !== `Bearer ${cronSecret}` && querySecret !== cronSecret) {
        return NextResponse.json(
          { error: "Unauthorized" },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    const forceParam = request.nextUrl.searchParams.get("force");
    const forceManual = forceParam === "1" || forceParam === "true";

    const result = await runAutonomousHourlyAnalysisAllUsers({ forceManual });
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Cron hourly AI error:", error);
    return NextResponse.json(
      {
        executed: false,
        skipped: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to run autonomous hourly AI analysis.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
