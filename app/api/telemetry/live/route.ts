import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { fetchLiveDeyeTelemetry } from "@/lib/deye-service";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const payload = await fetchLiveDeyeTelemetry(auth.user.id, {
      configOverride: auth.config,
    });
    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error) {
    console.error("Live telemetry route error:", error);
    return NextResponse.json(
      { ok: false, error: "Unable to fetch live telemetry." },
      { status: 500 }
    );
  }
}
