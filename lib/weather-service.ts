import type { PlantConfig, WeatherCache } from "@prisma/client";
import { prisma } from "./prisma";
import { formatHourMinute12h, formatIstDateFull, formatIstDateShort, getIstParts, shiftIstDate } from "./time";

export interface WeatherPastCompletedRow {
  date: string;
  generationKwh: number;
}

const weatherBgRefreshInFlight = new Map<string, Promise<void>>();

export interface HourlySolarWeather {
  timeIso: string; // YYYY-MM-DDTHH:00 (IST)
  dateStr: string;
  hour: number;
  timeLabel12h: string;
  tempC: number;
  cloudCoverPct: number;
  irradianceWm2: number;
  predictedPowerW: number;
  uncalibratedPowerW: number;
  weatherCode: number;
  weatherLabel: string;
}

export interface DailySolarForecast {
  date: string;
  dayLabel: string;
  shortDate: string;
  weatherCode: number;
  weatherLabel: string;
  tempMinC: number;
  tempMaxC: number;
  avgCloudCoverPct: number;
  sunshineHours: number;
  predictedKwh: number;
  uncalibratedKwh: number;
  peakPowerW: number;
  peakWindow12h: string;
}

export interface WeatherForecastPayload {
  fetchedAt: string;
  isFallback: boolean;
  location: {
    latitude: number;
    longitude: number;
    panelTilt: number;
    panelAzimuth: number;
  };
  efficiencyCalFactor: number;
  todayDate: string;
  todayPredictedKwh: number;
  todayAvgCloudCoverPct: number;
  todayPeakPowerW: number;
  todayPeakWindow12h: string;
  todayHourly: HourlySolarWeather[];
  hourlyByDateMap: Record<string, HourlySolarWeather[]>;
  pastDaysSummary: DailySolarForecast[];
  forecast7Days: DailySolarForecast[];
}

export function describeWmoCode(code: number): string {
  if (code === 0) return "Clear Sky";
  if (code === 1) return "Mainly Clear";
  if (code === 2) return "Partly Cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Mist / Morning Fog";
  if (code >= 51 && code <= 57) return "Light Drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 80 && code <= 82) return "Rain Showers";
  if (code >= 95) return "Thunderstorm";
  return "Partly Cloudy";
}

function computeUncalibratedSolarPowerW(
  irradianceWm2: number,
  tempC: number,
  capacityKw: number
): number {
  if (irradianceWm2 < 8) return 0;
  // Realistic mono-PERC + single-phase string inverter thermal & system model
  const cellTempC = tempC + 0.024 * irradianceWm2;
  const tempFactor = Math.max(0.82, 1 - 0.0032 * Math.max(0, cellTempC - 25));
  const systemPr = 0.94; // DC wiring + inverter AC conversion + low-soiling baseline
  const watts = capacityKw * 1000 * (irradianceWm2 / 1000) * tempFactor * systemPr;
  return Math.min(capacityKw * 1000, Math.max(0, Math.round(watts)));
}

function buildPeakWindowLabel(dayHours: HourlySolarWeather[]): string {
  const peakW = Math.max(...dayHours.map((h) => h.predictedPowerW), 0);
  if (peakW < 600) return "Low Sun Day";
  const threshold = Math.max(1200, peakW * 0.72);
  const peakHrs = dayHours.filter((h) => h.predictedPowerW >= threshold);
  if (peakHrs.length === 0) return "11:00 AM – 02:00 PM";
  const startH = peakHrs[0].hour;
  const endH = Math.min(18, peakHrs[peakHrs.length - 1].hour + 1);
  return `${formatHourMinute12h(startH, 0)} – ${formatHourMinute12h(endH, 0)}`;
}

interface OpenMeteoRaw {
  hourly: {
    time: string[];
    temperature_2m: Array<number | null>;
    cloud_cover: Array<number | null>;
    shortwave_radiation: Array<number | null>;
    global_tilted_irradiance?: Array<number | null>;
    weather_code?: Array<number | null>;
  };
  daily?: {
    time: string[];
    weather_code?: Array<number | null>;
    temperature_2m_max?: Array<number | null>;
    temperature_2m_min?: Array<number | null>;
    sunshine_duration?: Array<number | null>;
  };
}

function buildFallbackOpenMeteo(
  todayIst: string,
  panelTilt: number,
  panelAzimuth: number
): OpenMeteoRaw {
  const hourlyTime: string[] = [];
  const tempArr: number[] = [];
  const cloudArr: number[] = [];
  const ghiArr: number[] = [];
  const gtiArr: number[] = [];
  const wmoArr: number[] = [];

  const dailyTime: string[] = [];
  const dWmo: number[] = [];
  const dMax: number[] = [];
  const dMin: number[] = [];
  const dSun: number[] = [];

  // Orientation boost: Kerala ~11N winter/mild tilt 12 deg facing South gets ~5-8% better irradiance than flat
  const tiltFactor = 1 + Math.min(0.1, Math.max(-0.08, (panelTilt / 25) * 0.07)) - Math.abs(panelAzimuth) * 0.0005;

  for (let dayOffset = -7; dayOffset <= 6; dayOffset++) {
    const dateStr = shiftIstDate(todayIst, dayOffset);
    // Deterministic realistic Kerala coastal weather profile per calendar day
    const seed = dateStr.split("").reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 0) + dayOffset;
    const dayCloudBase = [14, 22, 18, 48, 28, 12, 19, 16, 24, 56, 32, 15, 20, 14][(dayOffset + 7) % 14];
    const dayCode = dayCloudBase > 45 ? 3 : dayCloudBase > 25 ? 2 : dayCloudBase > 16 ? 1 : 0;

    dailyTime.push(dateStr);
    dWmo.push(dayCode);
    dMin.push(24.2 + (seed % 3) * 0.4);
    dMax.push(32.5 + (seed % 4) * 0.5);
    dSun.push(Math.round((10.5 - (dayCloudBase / 100) * 5.2) * 3600));

    for (let h = 0; h < 24; h++) {
      const hourStr = `${dateStr}T${String(h).padStart(2, "0")}:00`;
      hourlyTime.push(hourStr);

      // Smooth diurnal temperature curve peaking at 2 PM IST
      const temp = 24.5 + 8.5 * Math.max(0, Math.sin(((h - 6) / 14) * Math.PI));
      tempArr.push(Number(temp.toFixed(1)));

      // Cloud cover varies smoothly across the day
      const cloudWave = Math.sin((h / 24) * Math.PI * 2 + seed) * 8;
      const cloud = Math.min(95, Math.max(5, Math.round(dayCloudBase + cloudWave)));
      cloudArr.push(cloud);
      wmoArr.push(cloud > 65 ? 3 : cloud > 35 ? 2 : cloud > 15 ? 1 : 0);

      // Solar irradiance between 06:15 and 18:00 IST peaking around 12:15 PM
      const solarAngle = ((h - 6.2) / 11.6) * Math.PI;
      const elevation = h >= 6 && h <= 18 ? Math.max(0, Math.sin(solarAngle)) : 0;
      const clearGhi = Math.pow(elevation, 1.45) * 900;
      const cloudAtten = 1 - 0.62 * Math.pow(cloud / 100, 1.35);
      const ghi = Math.round(clearGhi * cloudAtten);
      const gti = Math.round(ghi * tiltFactor);
      ghiArr.push(ghi);
      gtiArr.push(gti);
    }
  }

  return {
    hourly: {
      time: hourlyTime,
      temperature_2m: tempArr,
      cloud_cover: cloudArr,
      shortwave_radiation: ghiArr,
      global_tilted_irradiance: gtiArr,
      weather_code: wmoArr,
    },
    daily: {
      time: dailyTime,
      weather_code: dWmo,
      temperature_2m_max: dMax,
      temperature_2m_min: dMin,
      sunshine_duration: dSun,
    },
  };
}

function getDayLabel(dateStr: string, todayIst: string): string {
  if (dateStr === todayIst) return "Today";
  if (dateStr === shiftIstDate(todayIst, 1)) return "Tomorrow";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()];
}

function getWeatherCacheKey(config: PlantConfig, todayIst: string): string {
  return `${config.latitude.toFixed(4)}:${config.longitude.toFixed(4)}:${config.panelTilt.toFixed(1)}:${config.panelAzimuth.toFixed(1)}:${todayIst}:v2`;
}

function getWeatherGeoPrefix(config: PlantConfig): string {
  return `${config.latitude.toFixed(4)}:${config.longitude.toFixed(4)}:${config.panelTilt.toFixed(1)}:${config.panelAzimuth.toFixed(1)}:`;
}

export function isWeatherCacheStale(
  cached: { cacheKey: string; fetchedAt: Date } | null | undefined,
  config: PlantConfig
): boolean {
  const todayIst = getIstParts().dateStr;
  const cacheKey = getWeatherCacheKey(config, todayIst);
  if (!cached) return true;
  return (
    cached.cacheKey !== cacheKey ||
    Date.now() - cached.fetchedAt.getTime() >= 30 * 60 * 1000
  );
}

async function fetchOpenMeteoForecastRaw(config: PlantConfig): Promise<OpenMeteoRaw | null> {
  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${encodeURIComponent(String(config.latitude))}` +
    `&longitude=${encodeURIComponent(String(config.longitude))}` +
    `&hourly=temperature_2m,cloud_cover,shortwave_radiation,global_tilted_irradiance,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunshine_duration` +
    `&tilt=${encodeURIComponent(String(config.panelTilt))}` +
    `&azimuth=${encodeURIComponent(String(config.panelAzimuth))}` +
    `&timezone=Asia%2FKolkata&past_days=14&forecast_days=7`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as OpenMeteoRaw;
      if (json?.hourly?.time?.length) {
        return json;
      }
    }
  } catch {
    // Fallback gracefully if offline or Open-Meteo unreachable
  }
  return null;
}

export async function refreshWeatherCacheInBackground(
  config: PlantConfig
): Promise<void> {
  const existingPromise = weatherBgRefreshInFlight.get(config.userId);
  if (existingPromise) return existingPromise;

  const job = (async () => {
    try {
      const todayIst = getIstParts().dateStr;
      const cacheKey = getWeatherCacheKey(config, todayIst);
      const raw = await fetchOpenMeteoForecastRaw(config);
      if (!raw) return;

      const now = new Date();
      await prisma.weatherCache.upsert({
        where: { userId: config.userId },
        update: {
          cacheKey,
          payloadJson: JSON.stringify({ raw, isFallback: false }),
          fetchedAt: now,
        },
        create: {
          userId: config.userId,
          cacheKey,
          payloadJson: JSON.stringify({ raw, isFallback: false }),
          fetchedAt: now,
        },
      });
    } catch {
      // ignore background weather refresh failure
    } finally {
      weatherBgRefreshInFlight.delete(config.userId);
    }
  })();

  weatherBgRefreshInFlight.set(config.userId, job);
  return job;
}

export async function getWeatherAndSolarForecast(options: {
  userId: string;
  forceRefresh?: boolean;
  configOverride?: PlantConfig;
  weatherCacheOverride?: WeatherCache | null;
  pastCompletedOverride?: WeatherPastCompletedRow[];
  allowStaleCache?: boolean;
}): Promise<WeatherForecastPayload> {
  const { userId } = options;
  const config =
    options.configOverride ??
    (await prisma.plantConfig.findUnique({ where: { userId } })) ??
    (await prisma.plantConfig.create({ data: { userId } }));

  const todayIst = getIstParts().dateStr;
  const cacheKey = getWeatherCacheKey(config, todayIst);
  const geoPrefix = getWeatherGeoPrefix(config);

  const [cachedRow, pastCompleted] = await Promise.all([
    options.weatherCacheOverride !== undefined
      ? Promise.resolve(options.weatherCacheOverride)
      : prisma.weatherCache.findUnique({ where: { userId } }),
    options.pastCompletedOverride !== undefined
      ? Promise.resolve(options.pastCompletedOverride)
      : prisma.dailySummary.findMany({
          where: {
            userId,
            isCompleted: true,
            date: { lt: todayIst },
            generationKwh: { gt: 3.0 },
          },
          select: { date: true, generationKwh: true },
          orderBy: { date: "desc" },
          take: 7,
        }),
  ]);

  let raw: OpenMeteoRaw | null = null;
  let isFallback = false;
  let fetchedAt = new Date().toISOString();

  let parsedCached: { raw: OpenMeteoRaw; isFallback?: boolean } | null = null;
  if (cachedRow) {
    try {
      const parsed = JSON.parse(cachedRow.payloadJson) as {
        raw: OpenMeteoRaw;
        isFallback?: boolean;
      };
      if (parsed?.raw?.hourly?.time?.length) {
        parsedCached = parsed;
      }
    } catch {
      parsedCached = null;
    }
  }

  // Use fresh cache (< 30 mins), OR stale same-geometry cache covering today when allowStaleCache is enabled
  if (!options.forceRefresh && parsedCached && cachedRow) {
    const isFresh =
      cachedRow.cacheKey === cacheKey &&
      Date.now() - cachedRow.fetchedAt.getTime() < 30 * 60 * 1000;
    const isUsableStale =
      Boolean(options.allowStaleCache) &&
      cachedRow.cacheKey.startsWith(geoPrefix) &&
      parsedCached.raw.hourly.time.some((t) => t.startsWith(todayIst));

    if (isFresh || isUsableStale) {
      raw = parsedCached.raw;
      isFallback = Boolean(parsedCached.isFallback);
      fetchedAt = cachedRow.fetchedAt.toISOString();
    }
  }

  const pendingWrites: Promise<unknown>[] = [];

  if (!raw) {
    const liveRaw = await fetchOpenMeteoForecastRaw(config);
    if (liveRaw) {
      raw = liveRaw;
      isFallback = false;
      fetchedAt = new Date().toISOString();
    }

    if (!raw && parsedCached && parsedCached.raw.hourly.time.some((t) => t.startsWith(todayIst))) {
      raw = parsedCached.raw;
      isFallback = true;
      fetchedAt = cachedRow!.fetchedAt.toISOString();
    }

    if (!raw) {
      raw = buildFallbackOpenMeteo(todayIst, config.panelTilt, config.panelAzimuth);
      isFallback = true;
      fetchedAt = new Date().toISOString();
    }

    pendingWrites.push(
      prisma.weatherCache.upsert({
        where: { userId },
        update: {
          cacheKey,
          payloadJson: JSON.stringify({ raw, isFallback }),
          fetchedAt: new Date(fetchedAt),
        },
        create: {
          userId,
          cacheKey,
          payloadJson: JSON.stringify({ raw, isFallback }),
          fetchedAt: new Date(fetchedAt),
        },
      })
    );
  }

  // Build hourly records (initially uncalibrated, then apply calibration)
  const times = raw.hourly.time;
  const uncalibratedByDate = new Map<string, number>();

  for (let i = 0; i < times.length; i++) {
    const timeIso = times[i];
    const dateStr = timeIso.slice(0, 10);
    const temp = raw.hourly.temperature_2m?.[i] ?? 29;
    const gti = raw.hourly.global_tilted_irradiance?.[i];
    const ghi = raw.hourly.shortwave_radiation?.[i] ?? 0;
    const irradiance = Math.max(0, Number(gti ?? ghi ?? 0));
    const uncalW = computeUncalibratedSolarPowerW(irradiance, temp, config.capacityKw);
    uncalibratedByDate.set(dateStr, (uncalibratedByDate.get(dateStr) ?? 0) + uncalW / 1000);
  }

  // Compute efficiencyCalFactor ONLY from completed past full days, strictly clamped [0.85, 1.08]
  let calFactor = config.efficiencyCalFactor || 0.95;
  if (pastCompleted.length > 0) {
    let actualSum = 0;
    let uncalSum = 0;
    for (const day of pastCompleted) {
      const uncalKwh = uncalibratedByDate.get(day.date);
      if (uncalKwh && uncalKwh > 5.0) {
        actualSum += day.generationKwh;
        uncalSum += uncalKwh;
      }
    }
    if (uncalSum > 5.0) {
      const rawRatio = actualSum / uncalSum;
      calFactor = Number(Math.min(1.08, Math.max(0.85, rawRatio)).toFixed(3));
      if (Math.abs(calFactor - config.efficiencyCalFactor) >= 0.005) {
        pendingWrites.push(
          prisma.plantConfig.update({
            where: { userId },
            data: { efficiencyCalFactor: calFactor },
          })
        );
      }
    }
  }
  calFactor = Math.min(1.08, Math.max(0.85, calFactor));

  if (pendingWrites.length > 0) {
    await Promise.all(pendingWrites);
  }

  const hourlyByDate = new Map<string, HourlySolarWeather[]>();
  for (let i = 0; i < times.length; i++) {
    const timeIso = times[i];
    const dateStr = timeIso.slice(0, 10);
    const hour = Number(timeIso.slice(11, 13)) || 0;
    const temp = Number((raw.hourly.temperature_2m?.[i] ?? 29).toFixed(1));
    const cloud = Math.round(raw.hourly.cloud_cover?.[i] ?? 20);
    const gti = raw.hourly.global_tilted_irradiance?.[i];
    const ghi = raw.hourly.shortwave_radiation?.[i] ?? 0;
    const irradiance = Math.round(Math.max(0, Number(gti ?? ghi ?? 0)));
    const wmo = Number(raw.hourly.weather_code?.[i] ?? 1);
    const uncalW = computeUncalibratedSolarPowerW(irradiance, temp, config.capacityKw);
    const predW = Math.min(config.capacityKw * 1000, Math.round(uncalW * calFactor));

    const entry: HourlySolarWeather = {
      timeIso,
      dateStr,
      hour,
      timeLabel12h: formatHourMinute12h(hour, 0),
      tempC: temp,
      cloudCoverPct: cloud,
      irradianceWm2: irradiance,
      predictedPowerW: predW,
      uncalibratedPowerW: uncalW,
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
    };

    const bucket = hourlyByDate.get(dateStr) ?? [];
    bucket.push(entry);
    hourlyByDate.set(dateStr, bucket);
  }

  const dailyTimes = raw.daily?.time ?? Array.from(hourlyByDate.keys()).sort();
  const dailySummaryAll: DailySolarForecast[] = [];

  for (let i = 0; i < dailyTimes.length; i++) {
    const dateStr = dailyTimes[i];
    const hours = hourlyByDate.get(dateStr) ?? [];
    const daytimeHours = hours.filter((h) => h.hour >= 7 && h.hour <= 17);
    const avgCloud =
      daytimeHours.length > 0
        ? Math.round(daytimeHours.reduce((s, h) => s + h.cloudCoverPct, 0) / daytimeHours.length)
        : 20;
    const predictedKwh = Number(
      hours.reduce((s, h) => s + h.predictedPowerW / 1000, 0).toFixed(2)
    );
    const uncalibratedKwh = Number(
      hours.reduce((s, h) => s + h.uncalibratedPowerW / 1000, 0).toFixed(2)
    );
    const peakPowerW = Math.max(...hours.map((h) => h.predictedPowerW), 0);
    const temps = hours.map((h) => h.tempC);
    const tempMinC = Number((raw.daily?.temperature_2m_min?.[i] ?? Math.min(...temps, 24)).toFixed(1));
    const tempMaxC = Number((raw.daily?.temperature_2m_max?.[i] ?? Math.max(...temps, 33)).toFixed(1));
    const wmo = Number(raw.daily?.weather_code?.[i] ?? hours[12]?.weatherCode ?? 1);
    const sunshineHours = Number((((raw.daily?.sunshine_duration?.[i] ?? 28800) as number) / 3600).toFixed(1));

    dailySummaryAll.push({
      date: dateStr,
      dayLabel: getDayLabel(dateStr, todayIst),
      shortDate: formatIstDateShort(dateStr),
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
      tempMinC,
      tempMaxC,
      avgCloudCoverPct: avgCloud,
      sunshineHours,
      predictedKwh,
      uncalibratedKwh,
      peakPowerW,
      peakWindow12h: buildPeakWindowLabel(hours),
    });
  }

  const todayHourly = hourlyByDate.get(todayIst) ?? [];
  const hourlyByDateMap: Record<string, HourlySolarWeather[]> = {};
  for (const [dKey, hrs] of hourlyByDate) {
    hourlyByDateMap[dKey] = hrs;
  }
  const todayCard = dailySummaryAll.find((d) => d.date === todayIst);
  const pastDaysSummary = dailySummaryAll.filter((d) => d.date < todayIst);
  const forecast7Days = dailySummaryAll.filter((d) => d.date >= todayIst).slice(0, 7);

  return {
    fetchedAt,
    isFallback,
    location: {
      latitude: config.latitude,
      longitude: config.longitude,
      panelTilt: config.panelTilt,
      panelAzimuth: config.panelAzimuth,
    },
    efficiencyCalFactor: calFactor,
    todayDate: todayIst,
    todayPredictedKwh: todayCard?.predictedKwh ?? 21.5,
    todayAvgCloudCoverPct: todayCard?.avgCloudCoverPct ?? 20,
    todayPeakPowerW: todayCard?.peakPowerW ?? 4100,
    todayPeakWindow12h: todayCard?.peakWindow12h ?? "10:00 AM – 02:00 PM",
    todayHourly,
    hourlyByDateMap,
    pastDaysSummary,
    forecast7Days,
  };
}

export function interpolatePredictedPowerForMinute(
  todayHourly: HourlySolarWeather[],
  hour24: number,
  minute: number
): number {
  if (todayHourly.length === 0) return 0;
  const h0 = todayHourly.find((h) => h.hour === hour24);
  const h1 = todayHourly.find((h) => h.hour === Math.min(23, hour24 + 1));
  const v0 = h0?.predictedPowerW ?? 0;
  const v1 = h1?.predictedPowerW ?? v0;
  const frac = minute / 60;
  return Math.round(v0 + (v1 - v0) * frac);
}

export function interpolateWeatherForMinute(
  hourlyList: HourlySolarWeather[],
  hour24: number,
  minute: number
): {
  predictedPowerW: number;
  cloudCoverPct: number;
  irradianceWm2: number;
  tempC: number;
} {
  if (hourlyList.length === 0) {
    return { predictedPowerW: 0, cloudCoverPct: 0, irradianceWm2: 0, tempC: 28 };
  }
  const h0 =
    hourlyList.find((h) => h.hour === hour24) ??
    hourlyList.find((h) => h.hour >= hour24) ??
    hourlyList[hourlyList.length - 1];
  const h1 = hourlyList.find((h) => h.hour === Math.min(23, hour24 + 1)) ?? h0;
  const frac = minute / 60;
  const lerp = (a: number, b: number) => a + (b - a) * frac;

  return {
    predictedPowerW: Math.round(lerp(h0.predictedPowerW, h1.predictedPowerW)),
    cloudCoverPct: Math.round(lerp(h0.cloudCoverPct, h1.cloudCoverPct)),
    irradianceWm2: Math.round(lerp(h0.irradianceWm2, h1.irradianceWm2)),
    tempC: Number(lerp(h0.tempC, h1.tempC).toFixed(1)),
  };
}

export interface WeatherDateViewPayload {
  weather: WeatherForecastPayload;
  selectedDate: string;
  todayDate: string;
  maxForecastDate: string;
  isToday: boolean;
  isFuture: boolean;
  selectedDateLabel: string;
  selectedHourly: HourlySolarWeather[];
  selectedSummary: DailySolarForecast;
}

function buildArchiveOrSyntheticDateHours(
  raw: OpenMeteoRaw | null,
  dateStr: string,
  capacityKw: number,
  calFactor: number,
  todayIst: string,
  panelTilt: number,
  panelAzimuth: number
): { hours: HourlySolarWeather[]; summary: DailySolarForecast } {
  const safeRaw = raw?.hourly?.time?.length
    ? raw
    : buildFallbackOpenMeteo(dateStr, panelTilt, panelAzimuth);

  const hours: HourlySolarWeather[] = [];
  for (let i = 0; i < safeRaw.hourly.time.length; i++) {
    const timeIso = safeRaw.hourly.time[i];
    if (!timeIso.startsWith(dateStr)) continue;
    const hour = Number(timeIso.slice(11, 13)) || 0;
    const temp = Number((safeRaw.hourly.temperature_2m?.[i] ?? 29).toFixed(1));
    const cloud = Math.round(safeRaw.hourly.cloud_cover?.[i] ?? 20);
    const gti = safeRaw.hourly.global_tilted_irradiance?.[i];
    const ghi = safeRaw.hourly.shortwave_radiation?.[i] ?? 0;
    const irradiance = Math.round(Math.max(0, Number(gti ?? ghi ?? 0)));
    const wmo = Number(safeRaw.hourly.weather_code?.[i] ?? 1);
    const uncalW = computeUncalibratedSolarPowerW(irradiance, temp, capacityKw);
    const predW = Math.min(capacityKw * 1000, Math.round(uncalW * calFactor));

    hours.push({
      timeIso,
      dateStr,
      hour,
      timeLabel12h: formatHourMinute12h(hour, 0),
      tempC: temp,
      cloudCoverPct: cloud,
      irradianceWm2: irradiance,
      predictedPowerW: predW,
      uncalibratedPowerW: uncalW,
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
    });
  }

  hours.sort((a, b) => a.hour - b.hour);
  const daytime = hours.filter((h) => h.hour >= 7 && h.hour <= 17);
  const avgCloud =
    daytime.length > 0
      ? Math.round(daytime.reduce((s, h) => s + h.cloudCoverPct, 0) / daytime.length)
      : 20;
  const predictedKwh = Number(
    hours.reduce((s, h) => s + h.predictedPowerW / 1000, 0).toFixed(2)
  );
  const uncalibratedKwh = Number(
    hours.reduce((s, h) => s + h.uncalibratedPowerW / 1000, 0).toFixed(2)
  );
  const peakPowerW = Math.max(...hours.map((h) => h.predictedPowerW), 0);
  const temps = hours.map((h) => h.tempC);
  const tempMinC = Number(
    (safeRaw.daily?.temperature_2m_min?.[0] ?? Math.min(...temps, 24)).toFixed(1)
  );
  const tempMaxC = Number(
    (safeRaw.daily?.temperature_2m_max?.[0] ?? Math.max(...temps, 33)).toFixed(1)
  );
  const wmo = Number(safeRaw.daily?.weather_code?.[0] ?? hours[12]?.weatherCode ?? 1);
  const sunshineHours = Number(
    (((safeRaw.daily?.sunshine_duration?.[0] ?? 28800) as number) / 3600).toFixed(1)
  );

  return {
    hours,
    summary: {
      date: dateStr,
      dayLabel: getDayLabel(dateStr, todayIst),
      shortDate: formatIstDateShort(dateStr),
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
      tempMinC,
      tempMaxC,
      avgCloudCoverPct: avgCloud,
      sunshineHours,
      predictedKwh,
      uncalibratedKwh,
      peakPowerW,
      peakWindow12h: buildPeakWindowLabel(hours),
    },
  };
}

export async function getHourlyWeatherForDate(
  userId: string,
  requestedDate?: string | null,
  options?: {
    forceRefresh?: boolean;
    configOverride?: PlantConfig;
    weatherOverride?: WeatherForecastPayload;
  }
): Promise<WeatherDateViewPayload> {
  const config =
    options?.configOverride ??
    (await prisma.plantConfig.findUnique({ where: { userId } })) ??
    (await prisma.plantConfig.create({ data: { userId } }));

  const weather =
    options?.weatherOverride ??
    (await getWeatherAndSolarForecast({
      userId,
      forceRefresh: options?.forceRefresh,
      configOverride: config,
      allowStaleCache: !options?.forceRefresh,
    }));

  const todayDate = weather.todayDate;
  const maxForecastDate =
    weather.forecast7Days[weather.forecast7Days.length - 1]?.date ??
    shiftIstDate(todayDate, 6);

  const selectedDate =
    requestedDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) &&
    requestedDate <= maxForecastDate &&
    requestedDate >= "2020-01-01"
      ? requestedDate
      : todayDate;

  const isToday = selectedDate === todayDate;
  const isFuture = selectedDate > todayDate;
  const selectedDateLabel = isToday
    ? `Today, ${formatIstDateFull(selectedDate)}`
    : formatIstDateFull(selectedDate);

  const cachedHourly = weather.hourlyByDateMap?.[selectedDate];
  const cachedSummary =
    weather.forecast7Days.find((d) => d.date === selectedDate) ??
    weather.pastDaysSummary.find((d) => d.date === selectedDate);

  if (cachedHourly && cachedHourly.length > 0 && cachedSummary) {
    return {
      weather,
      selectedDate,
      todayDate,
      maxForecastDate,
      isToday,
      isFuture,
      selectedDateLabel,
      selectedHourly: cachedHourly,
      selectedSummary: cachedSummary,
    };
  }

  // Older past dates (> 14 days ago): query Open-Meteo Archive API with tilted POA irradiance
  let archiveRaw: OpenMeteoRaw | null = null;
  try {
    const archiveUrl =
      `https://archive-api.open-meteo.com/v1/archive` +
      `?latitude=${encodeURIComponent(String(config.latitude))}` +
      `&longitude=${encodeURIComponent(String(config.longitude))}` +
      `&start_date=${encodeURIComponent(selectedDate)}` +
      `&end_date=${encodeURIComponent(selectedDate)}` +
      `&hourly=temperature_2m,cloud_cover,shortwave_radiation,global_tilted_irradiance,weather_code` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunshine_duration` +
      `&tilt=${encodeURIComponent(String(config.panelTilt))}` +
      `&azimuth=${encodeURIComponent(String(config.panelAzimuth))}` +
      `&timezone=Asia%2FKolkata`;
    const res = await fetch(archiveUrl, {
      signal: AbortSignal.timeout(6500),
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as OpenMeteoRaw;
      if (json?.hourly?.time?.length) {
        archiveRaw = json;
      }
    }
  } catch {
    // Gracefully fall back if offline
  }

  const built = buildArchiveOrSyntheticDateHours(
    archiveRaw,
    selectedDate,
    config.capacityKw,
    weather.efficiencyCalFactor,
    todayDate,
    config.panelTilt,
    config.panelAzimuth
  );

  return {
    weather,
    selectedDate,
    todayDate,
    maxForecastDate,
    isToday,
    isFuture,
    selectedDateLabel,
    selectedHourly: built.hours,
    selectedSummary: built.summary,
  };
}
