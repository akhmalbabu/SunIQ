import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { AnalysisMode, getAnalysisSnapshot } from "@/lib/analysis-service";

const VALID_MODES: AnalysisMode[] = ["day", "month", "year", "lifetime"];

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const rawMode = request.nextUrl.searchParams.get("mode") ?? "day";
    const mode: AnalysisMode = VALID_MODES.includes(rawMode as AnalysisMode)
      ? (rawMode as AnalysisMode)
      : "day";
    const target = request.nextUrl.searchParams.get("target");

    const data = await getAnalysisSnapshot(auth.user.id, mode, target, {
      configOverride: auth.config,
    });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Analysis API error:", error);
    return NextResponse.json(
      { error: "Unable to load multi-period analysis." },
      { status: 500 }
    );
  }
}
