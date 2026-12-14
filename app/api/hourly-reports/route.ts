import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  getHourlyAiReportsForDate,
  runAutonomousHourlyAnalysisForUser,
} from "@/lib/autonomous-hourly-ai";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const dateParam = request.nextUrl.searchParams.get("date");
    const data = await getHourlyAiReportsForDate(auth.user.id, dateParam);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Hourly reports GET error:", error);
    return NextResponse.json(
      { error: "Failed to load hourly AI reports." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const result = await runAutonomousHourlyAnalysisForUser(auth.user.id, {
      forceManual: true,
    });
    const list = await getHourlyAiReportsForDate(auth.user.id, result.dateStr);
    return NextResponse.json(
      { result, ...list },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Hourly reports POST error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to generate hourly AI diagnostic report.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
