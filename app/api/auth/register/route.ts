import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  hashUserPassword,
  setSessionCookie,
  signSessionToken,
} from "@/lib/auth";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      email?: string;
      password?: string;
    };

    const name = body.name?.trim() ?? "";
    const email = body.email?.trim().toLowerCase() ?? "";
    const password = body.password ?? "";

    if (name.length < 2) {
      return NextResponse.json(
        { error: "Please enter your full name (at least 2 characters)." },
        { status: 400 }
      );
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters." },
        { status: 400 }
      );
    }

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    const passwordHash = await hashUserPassword(password);
    const defaultPlantName = `${name.split(/\s+/)[0]} Solar`;

    const user = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        plantConfig: {
          create: {
            plantName: defaultPlantName,
            useMockData: false,
          },
        },
      },
      select: { id: true, name: true, email: true },
    });

    const token = await signSessionToken(user);
    const res = NextResponse.json(
      {
        user,
        isConfigured: false,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
    setSessionCookie(res, token, request);
    return res;
  } catch (error) {
    console.error("Auth register error:", error);
    return NextResponse.json(
      { error: "Unable to create account right now." },
      { status: 500 }
    );
  }
}
