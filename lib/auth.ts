import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { PlantConfig } from "@prisma/client";
import { prisma } from "./prisma";

export const SESSION_COOKIE_NAME = "suniq_session";
const SESSION_DURATION_SEC = 60 * 60 * 24 * 30; // 30 days

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
}

function getAuthSecretBytes(): Uint8Array {
  const secret =
    process.env.AUTH_SECRET?.trim() || "suniq-default-secret-key-change-in-prod";
  return new TextEncoder().encode(secret);
}

export async function hashUserPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyUserPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signSessionToken(user: AuthenticatedUser): Promise<string> {
  return new SignJWT({
    userId: user.id,
    email: user.email,
    name: user.name,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DURATION_SEC}s`)
    .sign(getAuthSecretBytes());
}

export async function verifySessionToken(
  token: string
): Promise<AuthenticatedUser | null> {
  try {
    const { payload } = await jwtVerify(token, getAuthSecretBytes());
    const userId = String(payload.userId ?? payload.sub ?? "").trim();
    const email = String(payload.email ?? "").trim();
    const name = String(payload.name ?? "").trim();
    if (!userId) return null;
    return { id: userId, email, name };
  } catch {
    return null;
  }
}

function isHttpsRequest(request?: NextRequest): boolean {
  if (!request) return false;
  const proto = request.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim().toLowerCase() === "https";
  return request.nextUrl.protocol === "https:";
}

export function setSessionCookie(
  response: NextResponse,
  token: string,
  request?: NextRequest
) {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: SESSION_DURATION_SEC,
  });
}

export function clearSessionCookie(
  response: NextResponse,
  request?: NextRequest
) {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: 0,
  });
}

export function isPlantConfigured(
  config?: {
    deyeAppId?: string | null;
    deyeAppSecret?: string | null;
    deyeAccount?: string | null;
    deyePasswordHash?: string | null;
    deyeAccessToken?: string | null;
  } | null
): boolean {
  if (!config) return false;
  return Boolean(
    config.deyeAppId?.trim() &&
      config.deyeAppSecret?.trim() &&
      config.deyeAccount?.trim() &&
      (config.deyePasswordHash || config.deyeAccessToken)
  );
}

export async function getAuthenticatedUserWithConfig(
  request?: NextRequest
): Promise<{ user: AuthenticatedUser; config: PlantConfig } | null> {
  let rawToken: string | undefined;
  if (request) {
    rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  } else {
    const store = await cookies();
    rawToken = store.get(SESSION_COOKIE_NAME)?.value;
  }

  if (!rawToken) return null;
  const decoded = await verifySessionToken(rawToken);
  if (!decoded) return null;

  const row = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: {
      id: true,
      name: true,
      email: true,
      plantConfig: true,
    },
  });
  if (!row) return null;

  const config =
    row.plantConfig ??
    (await prisma.plantConfig.create({
      data: { userId: row.id },
    }));

  return {
    user: { id: row.id, name: row.name, email: row.email },
    config,
  };
}

export async function requireAuthWithConfig(request?: NextRequest): Promise<
  | { ok: true; user: AuthenticatedUser; config: PlantConfig }
  | { ok: false; response: NextResponse }
> {
  const result = await getAuthenticatedUserWithConfig(request);
  if (!result) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }
  return { ok: true, user: result.user, config: result.config };
}

export async function getAuthenticatedUser(
  request?: NextRequest
): Promise<AuthenticatedUser | null> {
  let rawToken: string | undefined;
  if (request) {
    rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  } else {
    const store = await cookies();
    rawToken = store.get(SESSION_COOKIE_NAME)?.value;
  }

  if (!rawToken) return null;
  const decoded = await verifySessionToken(rawToken);
  if (!decoded) return null;

  const user = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: { id: true, name: true, email: true },
  });
  return user;
}

export async function requireAuth(request?: NextRequest): Promise<
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; response: NextResponse }
> {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }
  return { ok: true, user };
}
