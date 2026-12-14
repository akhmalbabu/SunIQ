import { NextResponse, connection } from "next/server";

export async function GET() {
  await connection();
  return NextResponse.json(
    {
      status: "ok",
      app: "SunIQ",
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
