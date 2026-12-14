import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  isPlantConfigured,
  setSessionCookie,
  signSessionToken,
  verifyUserPassword,
} from "@/lib/auth";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      username?: string;
      identifier?: string;
      password?: string;
    };

    const rawIdent = (
      body.email ??
      body.username ??
      body.identifier ??
      ""
    ).trim();
    const password = body.password ?? "";

    if (!rawIdent || !password) {
      return NextResponse.json(
        { error: "Please enter both email/username and password." },
        { status: 400 }
      );
    }

    let user = await prisma.user.findUnique({
      where: { email: rawIdent.toLowerCase() },
      include: { plantConfig: true },
    });

    if (!user && !rawIdent.includes("@")) {
      user = await prisma.user.findFirst({
        where: { name: rawIdent },
        include: { plantConfig: true },
      });
    }

    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const valid = await verifyUserPassword(password, user.passwordHash);
    if (!valid) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const config =
      user.plantConfig ??
      (await prisma.plantConfig.upsert({
        where: { userId: user.id },
        update: {},
        create: {
          userId: user.id,
          plantName: `${user.name.split(/\s+/)[0]} Solar`,
        },
      }));

    const safeUser = { id: user.id, name: user.name, email: user.email };
    const token = await signSessionToken(safeUser);
    const res = NextResponse.json(
      {
        user: safeUser,
        isConfigured: isPlantConfigured(config),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    setSessionCookie(res, token, request);
    return res;
  } catch (error) {
    console.error("Auth login error:", error);
    return NextResponse.json(
      { error: "Unable to sign in right now." },
      { status: 500 }
    );
  }
}
