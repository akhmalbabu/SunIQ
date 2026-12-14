import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCompleteDashboardSnapshot } from "@/lib/dashboard-service";

interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
}

function extractReadableGeminiError(err: unknown): {
  readable: string;
  raw: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? "Gemini API error");
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as {
        error?: { message?: string; status?: string; code?: number };
        message?: string;
      };
      const msg = parsed?.error?.message || parsed?.message;
      if (msg) {
        return { readable: msg, raw };
      }
    }
  } catch {
    // ignore JSON parse fallback
  }
  return { readable: raw, raw };
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as {
      message?: string;
      history?: ChatMessageInput[];
    };

    const userMessage = body.message?.trim();
    if (!userMessage) {
      return NextResponse.json(
        { error: "Please enter a question about your solar system." },
        { status: 400 }
      );
    }

    const [plantConfig, snapshot] = await Promise.all([
      prisma.plantConfig.findUnique({ where: { userId: auth.user.id } }),
      getCompleteDashboardSnapshot({ userId: auth.user.id }),
    ]);

    const apiKey = (plantConfig?.geminiApiKey || "").trim();

    if (!apiKey) {
      return NextResponse.json(
        {
          missingApiKey: true,
          reply:
            "Gemini AI API key is not configured yet. Add your Gemini API key in Settings (or `.env`) to chat in English or Malayalam. Meanwhile, the built-in Smart AI Action Advisor cards above update automatically without any API key.",
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const liveContext = {
      plant: {
        name: snapshot.config.plantName,
        label: `${snapshot.config.plantName} ${snapshot.config.capacityKw} kW`,
        topology: "Single-Phase On-Grid (Grid-Tied, NO battery storage)",
        capacityKw: snapshot.config.capacityKw,
        location: "Kerala, India",
        tiltDeg: snapshot.config.panelTilt,
        azimuthDeg: snapshot.config.panelAzimuth,
        efficiencyCalibrationFactor: snapshot.config.efficiencyCalFactor,
        dataMode: snapshot.config.deyeConnected ? "Live Deye Cloud India" : "Awaiting Deye Sync",
      },
      liveTelemetry: {
        powerW: snapshot.overview.row1.livePowerW,
        status: snapshot.overview.row1.liveStatus,
        dayEnergyKwh: snapshot.overview.row1.dayEnergyKwh,
        todayPredictedKwh: snapshot.overview.row1.todayPredictedKwh,
        todayPeakPowerW: snapshot.overview.row1.todayPeakPowerW,
        todayPeakWindow12h: snapshot.overview.row1.todayPeakWindow12h,
        gridVoltageL1V: snapshot.overview.row2.gridVoltageV,
        gridCurrentL1A: snapshot.overview.row2.gridCurrentA,
        dcVoltageV: snapshot.overview.row2.dcVoltageV,
        dcCurrentA: snapshot.overview.row2.dcCurrentA,
        acVoltageV: snapshot.overview.row2.acVoltageV,
        acCurrentA: snapshot.overview.row2.acCurrentA,
        inverterTempC: snapshot.overview.technicalDetails.inverterTempC,
        efficiencyPct: snapshot.overview.technicalDetails.efficiencyPct,
      },
      productionAndSavings: {
        thisMonthProductionKwh: snapshot.overview.row3.thisMonthProductionKwh,
        thisMonthPredictedKwh: snapshot.overview.row3.thisMonthPredictedKwh,
        thisYearProductionKwh: snapshot.overview.row3.thisYearProductionKwh,
        todaySavedInr: snapshot.overview.row5.todaySavedInr,
        thisMonthSavedInr: snapshot.overview.row5.thisMonthSavedInr,
        totalLifetimeSavedInr: snapshot.overview.row5.totalSavedInr,
      },
      ksebThirdOfMonthBilling: {
        cycleWindow: `${snapshot.billing.cycleStart} to ${snapshot.billing.cycleEnd}`,
        daysRemaining: snapshot.billing.daysRemaining,
        cycleExportKwh: snapshot.billing.cycleExportKwh,
        cycleImportKwh: snapshot.billing.cycleImportKwh,
        carriedForwardBankedKwh: snapshot.billing.carriedForwardKwh,
        netBalanceKwh: snapshot.billing.netBalanceKwh,
        estimatedBillOrCreditInr: snapshot.billing.estimatedBillOrCreditInr,
        isCreditBalance: snapshot.billing.isCreditBalance,
        projectedEndNetBalanceKwh: snapshot.billing.projectedEndNetBalanceKwh,
      },
      overVoltageDiagnostics264V: {
        thresholdV: snapshot.config.voltageThreshold,
        warningV: snapshot.config.voltageWarning,
        todayPeakVoltageV: snapshot.overVoltage.todayPeakVoltageV,
        todaySpikeCount: snapshot.overVoltage.todaySpikeCount,
        spikeCount7d: snapshot.overVoltage.spikeCount7d,
        daytimeTripsTotal: snapshot.overVoltage.daytimeTripsTotal,
        estimatedLostKwh: snapshot.overVoltage.totalLostKwh,
        recentEvents: snapshot.overVoltage.events.slice(0, 5).map((e) => ({
          time12h: e.timeLabel12h,
          peakVoltageV: e.peakVoltageV,
          duration: e.durationLabel,
          lostKwh: e.estimatedLostKwh,
          title: e.title,
        })),
      },
      forecast7Days: snapshot.weather.forecast7Days.map((d) => ({
        date: d.date,
        day: d.dayLabel,
        weather: d.weatherLabel,
        cloudPct: d.avgCloudCoverPct,
        predictedKwh: d.predictedKwh,
        peakWindow12h: d.peakWindow12h,
      })),
    };

    const systemInstruction = `You are a helpful, concise solar energy advisor for ${snapshot.config.plantName} (${snapshot.config.capacityKw} kW Single-Phase On-Grid Solar Inverter system in Kerala, India).
STRICT RULES:
- This system has NO batteries (no SoC, no battery charge/discharge). Never mention batteries.
- Use 12-hour IST time format (hh:mm AM/PM) and INR (₹) for money.
- Reply in the SAME language the user writes in (Malayalam if they ask in Malayalam or Manglish, English if they ask in English).
- Never cite raw technical inverter error codes (like F18, F33, F35) unless the user specifically asks for technical codes; explain in clear, everyday language.
- Base all numbers strictly on this live plant JSON snapshot:
${JSON.stringify(liveContext, null, 2)}`;

    const ai = new GoogleGenAI({ apiKey });

    const historyText = (body.history ?? [])
      .slice(-6)
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
      .join("\n");

    const promptContent = historyText
      ? `Previous conversation:\n${historyText}\n\nCurrent question: ${userMessage}`
      : userMessage;

    const modelsToTry = [
      "gemini-3.8-flash",
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
    ] as const;
    let lastError: unknown = null;

    for (const modelName of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: promptContent,
          config: {
            systemInstruction,
            temperature: 0.4,
            abortSignal: AbortSignal.timeout(25000),
          },
        });

        return NextResponse.json(
          {
            modelUsed: modelName,
            reply:
              response.text?.trim() ||
              "I checked your live solar data, but could not generate a response right now.",
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      } catch (err) {
        lastError = err;
      }
    }

    const { readable, raw } = extractReadableGeminiError(lastError);
    return NextResponse.json(
      {
        error: `Gemini API Error: ${readable}`,
        technicalInfo: raw,
      },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const { readable, raw } = extractReadableGeminiError(error);
    return NextResponse.json(
      {
        error: `Chat request error: ${readable}`,
        technicalInfo: raw,
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
