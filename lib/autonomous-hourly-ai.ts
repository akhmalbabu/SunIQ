import { GoogleGenAI } from "@google/genai";
import { prisma } from "./prisma";
import { syncDeyeData } from "./deye-service";
import { getCompleteDashboardSnapshot } from "./dashboard-service";
import { getWeatherAndSolarForecast } from "./weather-service";
import { computeSunriseSunsetForDate, resolvePlantCoordinates } from "./sun-astronomy";
import {
  formatHourMinute12h,
  getIstDayBounds,
  getIstParts,
  makeIstDate,
  shiftIstDate,
} from "./time";
import { getTimezoneShortLabel, resolvePlantTimezone } from "./timezone";

export type HourlyReportStatus = "NORMAL" | "WARNING" | "ISSUE";

export interface HourlyAiReportDto {
  id: string;
  dateStr: string;
  hourSlot: number;
  timeLabel: string;
  status: HourlyReportStatus;
  actualPowerW: number;
  predictedPowerW: number;
  hourEnergyKwh: number;
  peakGridVoltage: number;
  cloudCoverPct: number;
  whatHappenedMl: string;
  problemsDetectedMl: string;
  solutionMl: string;
  notified: boolean;
  createdAtIso: string;
}

export interface AutonomousHourlyRunResult {
  executed: boolean;
  skipped: boolean;
  reason: string;
  dateStr: string;
  hourSlot: number;
  modelUsed?: string;
  report?: HourlyAiReportDto;
}

const HEALTHY_PROBLEMS_ML =
  "പ്രശ്നങ്ങളൊന്നുമില്ല — പ്ലാന്റ് സാധാരണ നിലയിൽ പ്രവർത്തിക്കുന്നു";

const globalLock = globalThis as unknown as {
  __sunIqHourlyAiPromises?: Map<string, Promise<AutonomousHourlyRunResult>>;
};

function getLockMap(): Map<string, Promise<AutonomousHourlyRunResult>> {
  if (!globalLock.__sunIqHourlyAiPromises) {
    globalLock.__sunIqHourlyAiPromises = new Map();
  }
  return globalLock.__sunIqHourlyAiPromises;
}

function mapHourlyReport(row: {
  id: string;
  dateStr: string;
  hourSlot: number;
  timeLabel: string;
  status: string;
  actualPowerW: number;
  predictedPowerW: number;
  hourEnergyKwh: number;
  peakGridVoltage: number;
  cloudCoverPct: number;
  whatHappenedMl: string;
  problemsDetectedMl: string;
  solutionMl: string;
  notified: boolean;
  createdAt: Date;
}): HourlyAiReportDto {
  const statusUpper = row.status.toUpperCase();
  const normalizedStatus: HourlyReportStatus =
    statusUpper === "ISSUE"
      ? "ISSUE"
      : statusUpper === "WARNING"
      ? "WARNING"
      : "NORMAL";

  return {
    id: row.id,
    dateStr: row.dateStr,
    hourSlot: row.hourSlot,
    timeLabel: row.timeLabel,
    status: normalizedStatus,
    actualPowerW: Math.round(row.actualPowerW),
    predictedPowerW: Math.round(row.predictedPowerW),
    hourEnergyKwh: Number(row.hourEnergyKwh.toFixed(2)),
    peakGridVoltage: Number(row.peakGridVoltage.toFixed(1)),
    cloudCoverPct: Math.round(row.cloudCoverPct),
    whatHappenedMl: row.whatHappenedMl,
    problemsDetectedMl: row.problemsDetectedMl,
    solutionMl: row.solutionMl,
    notified: row.notified,
    createdAtIso: row.createdAt.toISOString(),
  };
}

async function fetchHourPrecipitationMm(
  latitude: number,
  longitude: number,
  dateStr: string,
  hourSlot: number
): Promise<number> {
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${encodeURIComponent(String(latitude))}` +
      `&longitude=${encodeURIComponent(String(longitude))}` +
      `&hourly=precipitation` +
      `&timezone=auto&forecast_days=1`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) return 0;
    const json = (await res.json()) as {
      hourly?: { time?: string[]; precipitation?: Array<number | null> };
    };
    const targetPrefix = `${dateStr}T${String(hourSlot).padStart(2, "0")}:`;
    const idx = json.hourly?.time?.findIndex((t) => t.startsWith(targetPrefix)) ?? -1;
    if (idx < 0) return 0;
    return Number((json.hourly?.precipitation?.[idx] ?? 0).toFixed(2));
  } catch {
    return 0;
  }
}

function normalizeGeminiJson(text: string): {
  status: HourlyReportStatus;
  whatHappenedMl: string;
  problemsDetectedMl: string;
  solutionMl: string;
} | null {
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;

  try {
    const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const rawStatus = String(parsed.status ?? "NORMAL").toUpperCase();
    const status: HourlyReportStatus =
      rawStatus === "ISSUE"
        ? "ISSUE"
        : rawStatus === "WARNING"
        ? "WARNING"
        : "NORMAL";

    const whatHappenedMl = String(parsed.whatHappenedMl ?? "").trim();
    const problemsDetectedMl = String(parsed.problemsDetectedMl ?? "").trim();
    const solutionMl = String(parsed.solutionMl ?? "").trim();

    if (!whatHappenedMl || !problemsDetectedMl || !solutionMl) return null;

    return {
      status,
      whatHappenedMl,
      problemsDetectedMl,
      solutionMl,
    };
  } catch {
    return null;
  }
}

function buildRuleBasedMalayalamDiagnosis(input: {
  timeLabel: string;
  hourSlot: number;
  actualPowerW: number;
  predictedPowerW: number;
  hourEnergyKwh: number;
  peakGridVoltage: number;
  voltageWarning: number;
  voltageThreshold: number;
  cloudCoverPct: number;
  precipitationMm: number;
  hasVoltageTripInHour: boolean;
  hasDaytimeDrop: boolean;
  recentInverterAlertTitle?: string;
  clearSkyEfficiencyPct: number | null;
  clearSkyDaysCount: number;
}): {
  status: HourlyReportStatus;
  whatHappenedMl: string;
  problemsDetectedMl: string;
  solutionMl: string;
} {
  const isOverVoltage =
    input.peakGridVoltage >= input.voltageThreshold || input.hasVoltageTripInHour;
  const isElevatedVoltage =
    !isOverVoltage && input.peakGridVoltage >= input.voltageWarning;
  const isSoilingSuspected =
    input.clearSkyDaysCount >= 3 &&
    input.clearSkyEfficiencyPct !== null &&
    input.clearSkyEfficiencyPct < 88;
  const isRainOrHeavyCloud = input.precipitationMm >= 0.4 || input.cloudCoverPct >= 65;

  let status: HourlyReportStatus = "NORMAL";
  if (
    isOverVoltage ||
    (input.hasDaytimeDrop && !isRainOrHeavyCloud) ||
    Boolean(input.recentInverterAlertTitle)
  ) {
    status = "ISSUE";
  } else if (isElevatedVoltage || isSoilingSuspected) {
    status = "WARNING";
  }

  const whatHappenedMl =
    `${input.timeLabel}-ന് സോളാർ പ്ലാന്റിൽ ശരാശരി ${Math.round(input.actualPowerW)}W ഉൽപ്പാദനം (പ്രതീക്ഷിച്ചത് ${Math.round(input.predictedPowerW)}W) രേഖപ്പെടുത്തി, ഈ മണിക്കൂറിൽ ${input.hourEnergyKwh.toFixed(2)} kWh വൈദ്യുതി ലഭിച്ചു. ` +
    `KSEB സിംഗിൾ-ഫേസ് വോൾട്ടേജ് പരമാവധി ${input.peakGridVoltage.toFixed(1)}V ഉം മേഘാവൃതം ${Math.round(input.cloudCoverPct)}% ഉം ആയിരുന്നു.`;

  const problems: string[] = [];
  if (isOverVoltage) {
    problems.push(
      `KSEB ലൈൻ വോൾട്ടേജ് ${input.peakGridVoltage.toFixed(1)}V ആയി സുരക്ഷാ പരിധിയായ ${input.voltageThreshold.toFixed(0)}V കടന്നതിനാൽ ഇൻവെർട്ടർ സുരക്ഷയ്ക്കായി താൽക്കാലികമായി ട്രിപ്പ്/പരിമിതി നേരിട്ടു.`
    );
  } else if (isElevatedVoltage) {
    problems.push(
      `ഗ്രിഡ് വോൾട്ടേജ് ${input.peakGridVoltage.toFixed(1)}V എന്ന ഉയർന്ന നിലയിലേക്ക് (${input.voltageWarning.toFixed(0)}V–${input.voltageThreshold.toFixed(0)}V ജാഗ്രതാ മേഖല) എത്തിയിട്ടുണ്ട്.`
    );
  }

  if (input.hasDaytimeDrop && !isOverVoltage) {
    if (isRainOrHeavyCloud) {
      problems.push(
        `കനത്ത മേഘാവൃതവും (${Math.round(input.cloudCoverPct)}%) കാലാവസ്ഥാ മാറ്റവും കാരണം സൂര്യപ്രകാശം കുറഞ്ഞതാണ് പകൽസമയ ഉൽപ്പാദനം താഴാൻ കാരണം.`
      );
    } else {
      problems.push(
        `നല്ല സൂര്യപ്രകാശം പ്രതീക്ഷിച്ചിരുന്ന സമയത്ത് ഉൽപ്പാദനം സാധാരണയിൽ താഴെ (${Math.round(input.actualPowerW)}W) രേഖപ്പെടുത്തി — പാനലുകളിൽ നിഴലോ ഇൻവെർട്ടർ/ഗ്രിഡ് തടസ്സമോ ഉണ്ടാകാൻ സാധ്യതയുണ്ട്.`
      );
    }
  }

  if (input.recentInverterAlertTitle) {
    problems.push(`ഇൻവെർട്ടറിൽ മുന്നറിയിപ്പ് രേഖപ്പെടുത്തിയിട്ടുണ്ട്: ${input.recentInverterAlertTitle}.`);
  }

  if (isSoilingSuspected && input.clearSkyEfficiencyPct !== null) {
    problems.push(
      `കഴിഞ്ഞ ${input.clearSkyDaysCount} തെളിഞ്ഞ ദിവസങ്ങളിലെ ശരാശരി കാര്യക്ഷമത ${input.clearSkyEfficiencyPct.toFixed(1)}% ആയി കുറഞ്ഞത് പാനലുകളിൽ പൊടി അടിഞ്ഞുകൂടിയതിന്റെ ലക്ഷണമാകാം.`
    );
  }

  const problemsDetectedMl =
    problems.length > 0 ? problems.join(" ") : HEALTHY_PROBLEMS_ML;

  let solutionMl = "";
  if (isOverVoltage) {
    solutionMl =
      `ഉച്ചസമയത്ത് (12:00 PM – 02:00 PM) വാട്ടർ പമ്പ്, വാഷിംഗ് മെഷീൻ അല്ലെങ്കിൽ AC പോലുള്ള ഉപകരണങ്ങൾ പ്രവർത്തിപ്പിച്ച് അധിക സോളാർ വൈദ്യുതി വീട്ടിൽ ഉപയോഗിക്കുക; ${input.voltageThreshold.toFixed(0)}V-ന് മുകളിൽ തുടർച്ചയായി ഉയരുന്നുവെങ്കിൽ KSEB-യിൽ ട്രാൻസ്ഫോർമർ ടാപ്പ് പരിശോധിക്കാൻ അറിയിക്കുക.`;
  } else if (isElevatedVoltage) {
    solutionMl =
      `വോൾട്ടേജ് ${input.voltageThreshold.toFixed(0)}V കടക്കുന്നത് ഒഴിവാക്കാൻ വാഷിംഗ് മെഷീൻ അല്ലെങ്കിൽ വാട്ടർ പമ്പ് ഇപ്പോൾ പ്രവർത്തിപ്പിക്കുന്നത് നല്ലതാണ്.`;
  } else if (isSoilingSuspected) {
    solutionMl =
      `വൈകുന്നേരമോ അതിരാവിലെയോ തണുത്ത വെള്ളത്തിൽ സോളാർ പാനലുകൾ മൃദുവായി കഴുകി വൃത്തിയാക്കുന്നത് വഴി ഉൽപ്പാദനം വീണ്ടും വർദ്ധിപ്പിക്കാം.`;
  } else if (input.hourSlot >= 10 && input.hourSlot <= 15 && input.actualPowerW >= 2500) {
    solutionMl =
      `ഉയർന്ന സോളാർ ഉൽപ്പാദനമുള്ള ഈ സമയത്ത് വാഷിംഗ് മെഷീൻ, അയൺ ബോക്സ്, വാട്ടർ പമ്പ് എന്നിവ പ്രവർത്തിപ്പിക്കുന്നത് KSEB ഇറക്കുമതി കുറയ്ക്കാൻ സഹായിക്കും.`;
  } else {
    solutionMl =
      `പ്രത്യേക നടപടികൾ ആവശ്യമില്ല; പ്ലാന്റ് മികച്ച രീതിയിൽ പ്രവർത്തിക്കുന്നു. പതിവുപോലെ പാനലുകൾ നിഴലില്ലാതെ സൂക്ഷിക്കുക.`;
  }

  return {
    status,
    whatHappenedMl,
    problemsDetectedMl,
    solutionMl,
  };
}

export async function runAutonomousHourlyAnalysisForUser(
  userId: string,
  options?: { forceManual?: boolean }
): Promise<AutonomousHourlyRunResult> {
  const forceManual = Boolean(options?.forceManual);

  // 1. Load user's PlantConfig & resolve dynamic plantTimezone + sunrise-to-sunset window
  const config = await prisma.plantConfig.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });

  const plantTz = resolvePlantTimezone(config.plantTimezone);
  const tzAbbr = getTimezoneShortLabel(plantTz);
  const ist = getIstParts(new Date(), plantTz);
  const hourSlot = ist.hour;
  const lockKey = `${userId}:${ist.dateStr}:${hourSlot}:${forceManual ? "manual" : "auto"}`;

  const locks = getLockMap();
  const inFlight = locks.get(lockKey);
  if (inFlight) {
    return inFlight;
  }

  const runPromise = (async (): Promise<AutonomousHourlyRunResult> => {
    const coords = resolvePlantCoordinates(config.latitude, config.longitude);
    let sunWin = computeSunriseSunsetForDate({
      latitude: coords.latitude,
      longitude: coords.longitude,
      dateStr: ist.dateStr,
      plantTimezone: plantTz,
    });
    try {
      const quickWeather = await getWeatherAndSolarForecast({
        userId,
        configOverride: config,
        allowStaleCache: true,
      });
      if (quickWeather?.todaySunWindow) {
        sunWin = quickWeather.todaySunWindow;
      }
    } catch {
      // keep astronomical sunrise-sunset fallback
    }

    if (!forceManual && (hourSlot < sunWin.startHour || hourSlot >= sunWin.endHour)) {
      return {
        executed: false,
        skipped: true,
        reason: `Outside active daylight window (Sunrise ${sunWin.sunrise12h} – Sunset ${sunWin.sunset12h} ${tzAbbr}).`,
        dateStr: ist.dateStr,
        hourSlot,
      };
    }

    // 2. Deduplication check unless forceManual
    if (!forceManual) {
      const existing = await prisma.hourlyAiReport.findUnique({
        where: {
          userId_dateStr_hourSlot: {
            userId,
            dateStr: ist.dateStr,
            hourSlot,
          },
        },
      });
      if (existing) {
        return {
          executed: false,
          skipped: true,
          reason: `Hourly report already generated for this ${tzAbbr} hour slot.`,
          dateStr: ist.dateStr,
          hourSlot,
          report: mapHourlyReport(existing),
        };
      }
    }

    // 3. Pull fresh Deye + live Weather data automatically
    let deyeSyncStatus = config.deyeAccessToken ? "Synced" : "Awaiting Deye sign-in";
    if (config.deyeAccessToken || config.deyeAccount) {
      try {
        const syncRes = await syncDeyeData(userId, { backfill: false });
        if (!syncRes.success) {
          deyeSyncStatus = `Deye sync warning: ${syncRes.message}`;
        }
      } catch (err) {
        deyeSyncStatus = `Deye sync retry deferred: ${
          err instanceof Error ? err.message : "Network delay"
        }`;
      }
    }

    const [snapshot, fallbackPrecipMm] = await Promise.all([
      getCompleteDashboardSnapshot({
        userId,
        forceWeatherRefresh: true,
        configOverride: config,
      }),
      fetchHourPrecipitationMm(coords.latitude, coords.longitude, ist.dateStr, hourSlot),
    ]);

    const liveSunWin = snapshot.weather.todaySunWindow ?? sunWin;

    const { startUtc: todayStartUtc, endUtc: todayEndUtc } = getIstDayBounds(
      ist.dateStr,
      plantTz
    );
    const hourStartUtc = makeIstDate(ist.dateStr, hourSlot, 0, 0, plantTz);
    const hourEndUtc = new Date(hourStartUtc.getTime() + 60 * 60 * 1000 - 1);

    const [
      readingsInHour,
      prevReadingBeforeHour,
      voltageEventsToday,
      recentInverterAlerts,
      completedClearDays,
    ] = await Promise.all([
      prisma.telemetryReading.findMany({
        where: { userId, timestamp: { gte: hourStartUtc, lte: hourEndUtc } },
        orderBy: { timestamp: "asc" },
      }),
      prisma.telemetryReading.findFirst({
        where: { userId, timestamp: { lt: hourStartUtc, gte: todayStartUtc } },
        orderBy: { timestamp: "desc" },
      }),
      prisma.voltageEvent.findMany({
        where: { userId, timestamp: { gte: todayStartUtc, lte: todayEndUtc } },
        orderBy: { timestamp: "desc" },
      }),
      prisma.inverterAlert.findMany({
        where: {
          userId,
          timestamp: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
          source: { not: "ai-hourly" },
        },
        orderBy: { timestamp: "desc" },
        take: 6,
      }),
      prisma.dailySummary.findMany({
        where: {
          userId,
          date: {
            gte: shiftIstDate(ist.dateStr, -14),
            lt: ist.dateStr,
          },
          isCompleted: true,
          avgCloudCoverPct: { lte: 30 },
          predictedKwh: { gte: 5 },
          generationKwh: { gt: 0 },
        },
        orderBy: { date: "desc" },
      }),
    ]);

    const weatherHour = snapshot.weather.todayHourly.find((h) => h.hour === hourSlot);
    const predictedPowerW = weatherHour?.predictedPowerW ?? 0;
    const expectedPowerKw = Number((predictedPowerW / 1000).toFixed(2));
    const cloudCoverPct =
      weatherHour?.cloudCoverPct ?? snapshot.overview.row1.todayAvgCloudCoverPct;
    const irradianceWm2 = weatherHour?.irradianceWm2 ?? 0;
    const directRadiationWm2 = weatherHour?.directRadiationWm2 ?? 0;
    const precipitationMm =
      weatherHour?.precipitationMm !== undefined && weatherHour.precipitationMm > 0
        ? weatherHour.precipitationMm
        : fallbackPrecipMm;
    const tempC = weatherHour?.tempC ?? 30;

    // Derive hour metrics accurately
    const actualPowerW =
      readingsInHour.length > 0
        ? Math.round(
            readingsInHour.reduce((sum, r) => sum + r.powerW, 0) / readingsInHour.length
          )
        : Math.round(snapshot.overview.row1.livePowerW);

    let hourEnergyKwh = 0;
    if (readingsInHour.length > 0) {
      const maxDayKwh = Math.max(...readingsInHour.map((r) => r.dayEnergyKwh));
      const baseDayKwh =
        prevReadingBeforeHour?.dayEnergyKwh ??
        (hourSlot <= liveSunWin.startHour ? 0 : readingsInHour[0].dayEnergyKwh);
      hourEnergyKwh = Math.max(0, maxDayKwh - baseDayKwh);
      if (hourEnergyKwh === 0 && actualPowerW > 0) {
        const elapsedFraction = Math.min(1, Math.max(0.1, (ist.minute + 1) / 60));
        hourEnergyKwh = (actualPowerW / 1000) * elapsedFraction;
      }
    }

    const peakGridVoltage =
      readingsInHour.length > 0
        ? Math.max(...readingsInHour.map((r) => r.gridVoltageV))
        : snapshot.overview.row2.gridVoltageV;

    const voltageEventsInHour = voltageEventsToday.filter(
      (ev) => ev.timestamp >= hourStartUtc && ev.timestamp <= hourEndUtc
    );
    const hasVoltageTripInHour = voltageEventsInHour.some(
      (ev) => ev.peakVoltageV >= config.voltageThreshold || ev.isDaytimeTrip
    );
    const hasDaytimeDrop =
      hourSlot >= liveSunWin.startHour + 1 &&
      hourSlot < liveSunWin.endHour - 1 &&
      predictedPowerW >= 1200 &&
      actualPowerW < Math.max(180, predictedPowerW * 0.25);

    // 14-day rolling clear-sky efficiency baseline
    let clearSkyEfficiencyPct: number | null = null;
    if (completedClearDays.length > 0) {
      const genSum = completedClearDays.reduce((s, d) => s + d.generationKwh, 0);
      const predSum = completedClearDays.reduce((s, d) => s + d.predictedKwh, 0);
      if (predSum > 0) {
        clearSkyEfficiencyPct = Number(((genSum / predSum) * 100).toFixed(1));
      }
    }

    const timeLabel =
      hourSlot >= liveSunWin.startHour && hourSlot < liveSunWin.endHour
        ? formatHourMinute12h(hourSlot, 0)
        : formatHourMinute12h(hourSlot, ist.minute);

    const diagnosticContext = {
      plant: {
        name: config.plantName,
        capacityKw: config.capacityKw,
        topology: "Single-Phase On-Grid (NO battery storage)",
        tiltDeg: config.panelTilt,
        azimuthDeg: config.panelAzimuth,
        nominalVoltageV: config.voltageNominal,
        warningVoltageV: config.voltageWarning,
        tripVoltageV: config.voltageThreshold,
        syncStatus: deyeSyncStatus,
        activeDaylightWindow: `${liveSunWin.sunrise12h} – ${liveSunWin.sunset12h}`,
      },
      currentHourIst: {
        date: ist.dateStr,
        hourSlot,
        timeLabel12h: timeLabel,
        actualPowerW,
        predictedPowerW,
        expectedPowerKw,
        hourEnergyKwh: Number(hourEnergyKwh.toFixed(2)),
        dayEnergySoFarKwh: snapshot.overview.row1.dayEnergyKwh,
        peakGridVoltageV: Number(peakGridVoltage.toFixed(1)),
        liveGridCurrentA: snapshot.overview.row2.gridCurrentA,
        cloudCoverPct,
        irradianceWm2,
        directRadiationWm2,
        ambientTempC: tempC,
        precipitationMm,
        weatherSummaryLabel: weatherHour?.weatherLabel ?? "Clear/Partly Cloudy",
        hasDaytimeProductionDrop: hasDaytimeDrop,
      },
      voltageDiagnostics264V: {
        eventsInThisHour: voltageEventsInHour.map((e) => ({
          peakVoltageV: e.peakVoltageV,
          isDaytimeTrip: e.isDaytimeTrip,
          estimatedLostKwh: e.estimatedLostKwh,
          title: e.title,
          explanation: e.explanation,
        })),
        todaySpikeCount: snapshot.overVoltage.todaySpikeCount,
        todayPeakVoltageV: snapshot.overVoltage.todayPeakVoltageV,
        daytimeTripsTotal: snapshot.overVoltage.daytimeTripsTotal,
      },
      recentInverterAlarmsPlain: recentInverterAlerts.map((a) => ({
        title: a.title,
        explanation: a.explanation,
        severity: a.severity,
      })),
      billing3rdOfMonthKseb: {
        cycleWindow: `${snapshot.billing.cycleStart} to ${snapshot.billing.cycleEnd}`,
        cycleExportKwh: snapshot.billing.cycleExportKwh,
        cycleImportKwh: snapshot.billing.cycleImportKwh,
        netBalanceKwh: snapshot.billing.netBalanceKwh,
        estimatedBillOrCreditInr: snapshot.billing.estimatedBillOrCreditInr,
        isCreditBalance: snapshot.billing.isCreditBalance,
      },
      efficiency14DayBaseline: {
        clearSkyDaysSampled: completedClearDays.length,
        clearSkyEfficiencyPct,
        soilingSuspected:
          completedClearDays.length >= 3 &&
          clearSkyEfficiencyPct !== null &&
          clearSkyEfficiencyPct < 88,
      },
    };

    const apiKey = (config.geminiApiKey || "").trim();
    let diagnosis = buildRuleBasedMalayalamDiagnosis({
      timeLabel,
      hourSlot,
      actualPowerW,
      predictedPowerW,
      hourEnergyKwh,
      peakGridVoltage,
      voltageWarning: config.voltageWarning,
      voltageThreshold: config.voltageThreshold,
      cloudCoverPct,
      precipitationMm,
      hasVoltageTripInHour,
      hasDaytimeDrop,
      recentInverterAlertTitle: recentInverterAlerts[0]?.title,
      clearSkyEfficiencyPct,
      clearSkyDaysCount: completedClearDays.length,
    });
    let modelUsed = "built-in-diagnostic-engine";

    if (apiKey) {
      const ai = new GoogleGenAI({ apiKey });
      const modelsToTry = [
        "gemini-3.8-flash",
        "gemini-4-hydrogen",
        "gemini-3.5-flash-lite",
      ] as const;

      const systemInstruction = `You are an autonomous solar diagnostics engineer monitoring "${config.plantName}" (${config.capacityKw} kW Single-Phase On-Grid Solar Inverter System in Kerala, India).
STRICT RULES:
1. This is strictly a Single-Phase On-Grid system (NO batteries, NO SoC, NO Telegram). Never mention batteries or Telegram.
2. Output MUST be valid JSON with exact keys: "status", "whatHappenedMl", "problemsDetectedMl", "solutionMl".
3. "status" MUST be one of: "NORMAL", "WARNING", or "ISSUE".
   - Use "ISSUE" if grid voltage >= ${config.voltageThreshold}V, active inverter fault exists, OR sharp daytime drop occurred under clear skies (low cloud cover, zero rain). Do NOT flag rain/heavy overcast weather drops as hardware faults.
   - Use "WARNING" if voltage is ${config.voltageWarning}V–${(config.voltageThreshold - 0.1).toFixed(1)}V or 14-day clear-sky efficiency < 88% (dust buildup).
   - Use "NORMAL" when performing normally or matching weather-adjusted expectedPowerKw (${expectedPowerKw} kW) under clouds (${cloudCoverPct}%) / rain (${precipitationMm} mm).
4. ALL descriptive text ("whatHappenedMl", "problemsDetectedMl", "solutionMl") MUST be written in clear, natural Malayalam using 12-hour local plant times (hh:mm AM/PM) and INR (₹).
5. NEVER include raw inverter error codes (like F18, F33, F35, 2101021). Explain causes in everyday Malayalam.
6. If status is "NORMAL" and no issues were found, set "problemsDetectedMl" to "${HEALTHY_PROBLEMS_ML}".
7. "whatHappenedMl": 2 concise Malayalam sentences citing key actual vs predicted watts, kWh, voltage, and cloud/rain metrics.
8. "solutionMl": practical, step-by-step Malayalam advice (e.g., turning on water pump/washing machine during 12:00 PM–02:00 PM if grid voltage approaches 258V–264V, cleaning dusty panels if 14-day clear-sky ratio dropped >10%, or reporting persistent 264V+ grid spikes to KSEB).`;

      for (const candidateModel of modelsToTry) {
        try {
          const response = await ai.models.generateContent({
            model: candidateModel,
            contents: `Analyze this live multi-source solar telemetry snapshot and return strict JSON:\n${JSON.stringify(
              diagnosticContext,
              null,
              2
            )}`,
            config: {
              systemInstruction,
              temperature: 0.25,
              responseMimeType: "application/json",
              abortSignal: AbortSignal.timeout(18000),
            },
          });

          const parsed = normalizeGeminiJson(response.text ?? "");
          if (parsed) {
            diagnosis = parsed;
            modelUsed = candidateModel;
            break;
          }
        } catch {
          // Automatically fall back to next model
        }
      }
    }

    // 4. Upsert HourlyAiReport & In-App Notification Bell entry strictly for userId
    const saved = await prisma.hourlyAiReport.upsert({
      where: {
        userId_dateStr_hourSlot: {
          userId,
          dateStr: ist.dateStr,
          hourSlot,
        },
      },
      update: {
        timeLabel,
        status: diagnosis.status,
        actualPowerW,
        predictedPowerW,
        hourEnergyKwh: Number(hourEnergyKwh.toFixed(2)),
        peakGridVoltage: Number(peakGridVoltage.toFixed(1)),
        cloudCoverPct,
        whatHappenedMl: diagnosis.whatHappenedMl,
        problemsDetectedMl: diagnosis.problemsDetectedMl,
        solutionMl: diagnosis.solutionMl,
        notified: true,
      },
      create: {
        userId,
        dateStr: ist.dateStr,
        hourSlot,
        timeLabel,
        status: diagnosis.status,
        actualPowerW,
        predictedPowerW,
        hourEnergyKwh: Number(hourEnergyKwh.toFixed(2)),
        peakGridVoltage: Number(peakGridVoltage.toFixed(1)),
        cloudCoverPct,
        whatHappenedMl: diagnosis.whatHappenedMl,
        problemsDetectedMl: diagnosis.problemsDetectedMl,
        solutionMl: diagnosis.solutionMl,
        notified: true,
      },
    });

    const statusBadgeMl =
      diagnosis.status === "ISSUE"
        ? "പ്രശ്നം കണ്ടെത്തി"
        : diagnosis.status === "WARNING"
        ? "ശ്രദ്ധിക്കുക"
        : "സാധാരണ നില";

    const alertSeverity =
      diagnosis.status === "ISSUE"
        ? "critical"
        : diagnosis.status === "WARNING"
        ? "warning"
        : "info";

    const alertCategory =
      peakGridVoltage >= config.voltageWarning || hasVoltageTripInHour
        ? "grid"
        : recentInverterAlerts.length > 0
        ? "inverter"
        : "weather";

    const externalId = `ai-hourly-${ist.dateStr}-${hourSlot}`;
    await prisma.inverterAlert.upsert({
      where: {
        userId_externalId: {
          userId,
          externalId,
        },
      },
      update: {
        timestamp: new Date(),
        severity: alertSeverity,
        category: alertCategory,
        title: `AI റിപ്പോർട്ട് (${timeLabel}): ${statusBadgeMl}`,
        explanation: `${diagnosis.whatHappenedMl} ${diagnosis.problemsDetectedMl}`,
        tip: diagnosis.solutionMl,
        rawCode: `AI_HOURLY_${ist.dateStr}_${String(hourSlot).padStart(2, "0")}`,
        rawDetails: JSON.stringify({
          modelUsed,
          actualPowerW,
          predictedPowerW,
          hourEnergyKwh: Number(hourEnergyKwh.toFixed(2)),
          peakGridVoltage: Number(peakGridVoltage.toFixed(1)),
          cloudCoverPct,
          precipitationMm,
          clearSkyEfficiencyPct,
        }),
        isRead: false,
        source: "ai-hourly",
      },
      create: {
        userId,
        externalId,
        timestamp: new Date(),
        severity: alertSeverity,
        category: alertCategory,
        title: `AI റിപ്പോർട്ട് (${timeLabel}): ${statusBadgeMl}`,
        explanation: `${diagnosis.whatHappenedMl} ${diagnosis.problemsDetectedMl}`,
        tip: diagnosis.solutionMl,
        rawCode: `AI_HOURLY_${ist.dateStr}_${String(hourSlot).padStart(2, "0")}`,
        rawDetails: JSON.stringify({
          modelUsed,
          actualPowerW,
          predictedPowerW,
          hourEnergyKwh: Number(hourEnergyKwh.toFixed(2)),
          peakGridVoltage: Number(peakGridVoltage.toFixed(1)),
          cloudCoverPct,
          precipitationMm,
          clearSkyEfficiencyPct,
        }),
        isRead: false,
        source: "ai-hourly",
      },
    });

    return {
      executed: true,
      skipped: false,
      reason: `Autonomous hourly AI analysis completed using ${modelUsed}.`,
      dateStr: ist.dateStr,
      hourSlot,
      modelUsed,
      report: mapHourlyReport(saved),
    };
  })();

  locks.set(lockKey, runPromise);
  try {
    return await runPromise;
  } finally {
    locks.delete(lockKey);
  }
}

export async function runAutonomousHourlyAnalysisAllUsers(options?: {
  forceManual?: boolean;
}) {
  const ist = getIstParts();
  const forceManual = Boolean(options?.forceManual);

  const configuredPlants = await prisma.plantConfig.findMany({
    where: {
      AND: [
        { deyeAppId: { not: "" } },
        { deyeAccount: { not: null } },
        { deyeAccount: { not: "" } },
      ],
    },
    select: { userId: true },
  });

  const results: Array<{
    userId: string;
    executed: boolean;
    skipped: boolean;
    reason: string;
  }> = [];

  for (const plant of configuredPlants) {
    try {
      const r = await runAutonomousHourlyAnalysisForUser(plant.userId, { forceManual });
      results.push({
        userId: plant.userId,
        executed: r.executed,
        skipped: r.skipped,
        reason: r.reason,
      });
    } catch (err) {
      results.push({
        userId: plant.userId,
        executed: false,
        skipped: false,
        reason: err instanceof Error ? err.message : "User diagnostic failed",
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  return {
    executed: results.some((r) => r.executed),
    skipped: results.length > 0 && results.every((r) => r.skipped),
    reason: `Processed ${configuredPlants.length} configured plant(s).`,
    dateStr: ist.dateStr,
    hourSlot: ist.hour,
    totalUsers: configuredPlants.length,
    executedCount: results.filter((r) => r.executed).length,
    skippedCount: results.filter((r) => r.skipped).length,
    results,
  };
}

export async function getHourlyAiReportsForDate(
  userId: string,
  requestedDate?: string | null
): Promise<{
  dateStr: string;
  todayIst: string;
  timezone: string;
  isToday: boolean;
  activeWindow: {
    startHour: number;
    endHour: number;
    sunrise12h: string;
    sunset12h: string;
    label: string;
  };
  reports: HourlyAiReportDto[];
}> {
  const config = await prisma.plantConfig.findUnique({ where: { userId } });
  const plantTz = resolvePlantTimezone(config?.plantTimezone);
  const todayIst = getIstParts(new Date(), plantTz).dateStr;
  const dateStr =
    requestedDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) &&
    requestedDate <= todayIst
      ? requestedDate
      : todayIst;

  const rows = await prisma.hourlyAiReport.findMany({
    where: { userId, dateStr },
    orderBy: { hourSlot: "desc" },
  });

  const coords = resolvePlantCoordinates(config?.latitude, config?.longitude);
  let sunWin = computeSunriseSunsetForDate({
    latitude: coords.latitude,
    longitude: coords.longitude,
    dateStr,
    plantTimezone: plantTz,
  });
  if (config) {
    try {
      const w = await getWeatherAndSolarForecast({
        userId,
        configOverride: config,
        allowStaleCache: true,
      });
      if (w?.todaySunWindow && dateStr === w.todayDate) {
        sunWin = w.todaySunWindow;
      }
    } catch {
      // keep astronomical sunrise-sunset fallback
    }
  }

  return {
    dateStr,
    todayIst,
    timezone: plantTz,
    isToday: dateStr === todayIst,
    activeWindow: {
      startHour: sunWin.startHour,
      endHour: sunWin.endHour,
      sunrise12h: sunWin.sunrise12h,
      sunset12h: sunWin.sunset12h,
      label: `Sunrise–Sunset (${sunWin.sunrise12h} – ${sunWin.sunset12h})`,
    },
    reports: rows.map(mapHourlyReport),
  };
}
