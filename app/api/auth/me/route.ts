import { NextRequest, NextResponse, connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { isPlantConfigured, requireAuth } from "@/lib/auth";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return NextResponse.json(
      { authenticated: false, error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const config = await prisma.plantConfig.findUnique({
    where: { userId: auth.user.id },
  });

  return NextResponse.json(
    {
      authenticated: true,
      user: auth.user,
      isConfigured: isPlantConfigured(config),
      deyeConnected: Boolean(config?.deyeAccessToken && config?.stationId),
      plantName: config?.plantName ?? "My Solar Plant",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
