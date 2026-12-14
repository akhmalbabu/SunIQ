import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { loginAndSyncDeye } from "@/lib/deye-service";

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as {
      baseUrl?: string;
      appId?: string;
      appSecret?: string;
      account?: string;
      password?: string;
    };

    if (!body.account?.trim() || !body.password) {
      return NextResponse.json(
        {
          success: false,
          message: "Please enter both your Deye Cloud email/mobile and password.",
        },
        { status: 400 }
      );
    }

    const result = await loginAndSyncDeye(auth.user.id, {
      baseUrl: body.baseUrl,
      appId: body.appId,
      appSecret: body.appSecret,
      account: body.account,
      password: body.password,
    });

    return NextResponse.json(result, {
      status: result.success ? 200 : 400,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Deye login route error:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Unable to sign in to Deye Cloud right now.",
      },
      { status: 500 }
    );
  }
}
