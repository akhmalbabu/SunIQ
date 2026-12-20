import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatIstDateTime12h } from "@/lib/time";
import { resolvePlantTimezone } from "@/lib/timezone";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const plantTz = resolvePlantTimezone(auth.config.plantTimezone);
    const alerts = await prisma.inverterAlert.findMany({
      where: { userId: auth.user.id },
      orderBy: { timestamp: "desc" },
      take: 40,
    });
    const unreadCount = alerts.filter((a) => !a.isRead).length;

    return NextResponse.json(
      {
        unreadCount,
        timezone: plantTz,
        alerts: alerts.map((a) => ({
          id: a.id,
          timestampIso: a.timestamp.toISOString(),
          timeLabel12h: formatIstDateTime12h(a.timestamp, plantTz),
          severity: a.severity,
          category: a.category,
          title: a.title,
          explanation: a.explanation,
          tip: a.tip,
          rawCode: a.rawCode,
          rawDetails: a.rawDetails,
          isRead: a.isRead,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Alerts GET error:", error);
    return NextResponse.json({ error: "Failed to load alerts." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as {
      id?: string;
      isRead?: boolean;
      markAllRead?: boolean;
    };

    if (body.markAllRead) {
      await prisma.inverterAlert.updateMany({
        where: { userId: auth.user.id, isRead: false },
        data: { isRead: true },
      });
    } else if (body.id) {
      await prisma.inverterAlert.updateMany({
        where: { id: body.id, userId: auth.user.id },
        data: { isRead: body.isRead ?? true },
      });
    }

    const unreadCount = await prisma.inverterAlert.count({
      where: { userId: auth.user.id, isRead: false },
    });
    return NextResponse.json(
      { success: true, unreadCount },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Alerts PATCH error:", error);
    return NextResponse.json({ error: "Failed to update alert status." }, { status: 500 });
  }
}
