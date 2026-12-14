import { NextRequest, NextResponse, connection } from "next/server";
import { isPlantConfigured, requireAuthWithConfig } from "@/lib/auth";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) {
    return NextResponse.json(
      { authenticated: false, error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      authenticated: true,
      user: auth.user,
      isConfigured: isPlantConfigured(auth.config),
      deyeConnected: Boolean(auth.config.deyeAccessToken && auth.config.stationId),
      plantName: auth.config.plantName ?? "My Solar Plant",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
