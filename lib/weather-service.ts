import type { PlantConfig, WeatherCache } from "@prisma/client";
import { prisma } from "./prisma";
import {
  calculateSolarPosition,
  computeSunriseSunsetForDate,
  resolvePlantCoordinates,
  resolveSunWindow,
  type SunWindowBounds,
} from "./sun-astronomy";
import { formatHourMinute12h, formatIstDateFull, formatIstDateShort, getIstParts, shiftIstDate } from "./time";
import { isValidTimeZone, resolvePlantTimezone } from "./timezone";

export interface WeatherPastCompletedRow {
  date: string;
  generationKwh: number;
}

const weatherBgRefreshInFlight = new Map<string, Promise<void>>();

export interface HourlySolarWeather {
  timeIso: string; // YYYY-MM-DDTHH:00 (plant local timezone)
  dateStr: string;
  hour: number;
  timeLabel12h: string;
  tempC: number;
  cloudCoverPct: number;
  precipitationMm: number;
  capeJkg?: number;
  irradianceWm2: number;
  directRadiationWm2: number;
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
  precipitationMm: number;
  sunshineHours: number;
  sunriseIso: string;
  sunsetIso: string;
  sunrise12h: string;
  sunset12h: string;
  sunriseDecimalHour: number;
  sunsetDecimalHour: number;
  startHour: number;
  endHour: number;
  predictedKwh: number;
  uncalibratedKwh: number;
  peakPowerW: number;
  peakTime12h: string;
  peakWindow12h: string;
}

export interface WeatherStormAlert {
  active: boolean;
  currentRisk: boolean;
  forecastWithin2h: boolean;
  severity: "none" | "warning" | "critical";
  weatherCode: number;
  capeJkg: number;
  precipitationMm: number;
  windowLabel12h: string;
  reason: string;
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
  timezone: string;
  todayDate: string;
  todaySunWindow: SunWindowBounds;
  todayPredictedKwh: number;
  todayAvgCloudCoverPct: number;
  todayPeakPowerW: number;
  todayPeakTime12h: string;
  todayPeakWindow12h: string;
  lastSignificantRainDate: string | null;
  stormAlert: WeatherStormAlert;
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

function computeWeatherSolarPowerW(params: {
  dateStr: string;
  hour: number;
  sunWindow: SunWindowBounds;
  latitude: number;
  longitude: number;
  shortwaveWm2: number;
  directRadWm2: number;
  gtiWm2: number | null | undefined;
  cloudCoverPct: number;
  precipitationMm: number;
  tempC: number;
  capacityKw: number;
  plantTimezone?: string | null;
}): number {
  const { hour, sunWindow } = params;
  // Strictly 0 W outside [sunrise, sunset]
  const sunlitFraction = Math.max(
    0,
    Math.min(hour + 1, sunWindow.sunsetDecimalHour) -
      Math.max(hour, sunWindow.sunriseDecimalHour)
  );
  if (sunlitFraction <= 0.02 || hour < sunWindow.startHour || hour > sunWindow.endHour) {
    return 0;
  }

  const measuredRad =
    params.gtiWm2 !== null && params.gtiWm2 !== undefined && params.gtiWm2 > 0
      ? params.gtiWm2
      : Math.max(params.shortwaveWm2, params.directRadWm2);

  let effectiveIrradiance = 0;
  if (measuredRad >= 6) {
    // Live weather radiation with local cloud & rain attenuation
    const cloudFineAtten = Math.max(0.28, 1 - 0.16 * (params.cloudCoverPct / 100));
    const rainAtten =
      params.precipitationMm > 0
        ? Math.max(0.28, 1 - Math.min(0.62, params.precipitationMm * 0.12))
        : 1;
    effectiveIrradiance = measuredRad * cloudFineAtten * rainAtten;
  } else {
    // Solar elevation geometry fallback during active daylight hours
    const midMinute = Math.min(
      sunWindow.sunsetMinute,
      Math.max(sunWindow.sunriseMinute, hour * 60 + 30)
    );
    const astro = calculateSolarPosition({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr: params.dateStr,
      minuteOfDay: midMinute,
      plantTimezone: params.plantTimezone,
    });
    if (astro.elevationDeg <= 1) return 0;
    const clearSkyIrradiance =
      980 * Math.pow(Math.sin((astro.elevationDeg * Math.PI) / 180), 1.35);
    const cloudAtten = 1 - 0.68 * Math.pow(params.cloudCoverPct / 100, 1.3);
    const rainAtten =
      params.precipitationMm > 0
        ? Math.max(0.25, 1 - Math.min(0.65, params.precipitationMm * 0.12))
        : 1;
    effectiveIrradiance = clearSkyIrradiance * cloudAtten * rainAtten;
  }

  // Thermal derating: ~ -0.4% per °C above 25°C
  const cellTempC = params.tempC + 0.022 * effectiveIrradiance;
  const tempFactor = Math.max(0.76, 1 - 0.004 * Math.max(0, cellTempC - 25));
  const systemPr = 0.94;
  const watts =
    params.capacityKw *
    1000 *
    (effectiveIrradiance / 1000) *
    tempFactor *
    systemPr *
    Math.min(1, sunlitFraction);

  return Math.min(params.capacityKw * 1000, Math.max(0, Math.round(watts)));
}

function buildDynamicPeakInfo(dayHours: HourlySolarWeather[]): {
  peakTime12h: string;
  peakWindow12h: string;
  peakPowerW: number;
} {
  let peakHour: HourlySolarWeather | null = null;
  for (const h of dayHours) {
    if (!peakHour || h.predictedPowerW > peakHour.predictedPowerW) {
      peakHour = h;
    }
  }
  const peakPowerW = peakHour?.predictedPowerW ?? 0;
  if (!peakHour || peakPowerW < 150) {
    return {
      peakTime12h: peakHour?.timeLabel12h ?? "--:--",
      peakWindow12h: "Low Sun Day",
      peakPowerW,
    };
  }

  const threshold = Math.max(400, peakPowerW * 0.78);
  const peakHrs = dayHours.filter((h) => h.predictedPowerW >= threshold);
  if (peakHrs.length === 0) {
    return {
      peakTime12h: peakHour.timeLabel12h,
      peakWindow12h: peakHour.timeLabel12h,
      peakPowerW,
    };
  }

  const startH = peakHrs[0].hour;
  const endH = Math.min(23, peakHrs[peakHrs.length - 1].hour + 1);
  return {
    peakTime12h: peakHour.timeLabel12h,
    peakWindow12h: `${formatHourMinute12h(startH, 0)} – ${formatHourMinute12h(endH, 0)}`,
    peakPowerW,
  };
}

interface OpenMeteoRaw {
  timezone?: string;
  utc_offset_seconds?: number;
  hourly: {
    time: string[];
    temperature_2m: Array<number | null>;
    cloud_cover: Array<number | null>;
    precipitation?: Array<number | null>;
    shortwave_radiation: Array<number | null>;
    direct_radiation?: Array<number | null>;
    global_tilted_irradiance?: Array<number | null>;
    weather_code?: Array<number | null>;
    cape?: Array<number | null>;
  };
  daily?: {
    time: string[];
    sunrise?: Array<string | null>;
    sunset?: Array<string | null>;
    weather_code?: Array<number | null>;
    temperature_2m_max?: Array<number | null>;
    temperature_2m_min?: Array<number | null>;
    sunshine_duration?: Array<number | null>;
    precipitation_sum?: Array<number | null>;
  };
}

function buildFallbackOpenMeteo(
  todayIst: string,
  panelTilt: number,
  panelAzimuth: number,
  latitude = 11.0,
  longitude = 75.9,
  plantTimezone?: string | null
): OpenMeteoRaw {
  const hourlyTime: string[] = [];
  const tempArr: number[] = [];
  const cloudArr: number[] = [];
  const precipArr: number[] = [];
  const ghiArr: number[] = [];
  const directArr: number[] = [];
  const gtiArr: number[] = [];
  const wmoArr: number[] = [];
  const capeArr: number[] = [];

  const dailyTime: string[] = [];
  const dSunrise: string[] = [];
  const dSunset: string[] = [];
  const dWmo: number[] = [];
  const dMax: number[] = [];
  const dMin: number[] = [];
  const dSun: number[] = [];
  const dPrecip: number[] = [];

  const tiltFactor =
    1 + Math.min(0.1, Math.max(-0.08, (panelTilt / 25) * 0.07)) - Math.abs(panelAzimuth) * 0.0005;

  for (let dayOffset = -7; dayOffset <= 6; dayOffset++) {
    const dateStr = shiftIstDate(todayIst, dayOffset);
    const sunWin = computeSunriseSunsetForDate({
      latitude,
      longitude,
      dateStr,
      plantTimezone,
    });
    const seed = dateStr.split("").reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 0) + dayOffset;
    const dayCloudBase = [14, 22, 18, 48, 28, 12, 19, 16, 24, 56, 32, 15, 20, 14][(dayOffset + 7) % 14];
    const dayCode = dayCloudBase > 45 ? 3 : dayCloudBase > 25 ? 2 : dayCloudBase > 16 ? 1 : 0;
    let dailyPrecipSum = 0;

    for (let h = 0; h < 24; h++) {
      const hourStr = `${dateStr}T${String(h).padStart(2, "0")}:00`;
      hourlyTime.push(hourStr);

      const temp = 24.5 + 8.5 * Math.max(0, Math.sin(((h - sunWin.startHour) / 14) * Math.PI));
      tempArr.push(Number(temp.toFixed(1)));

      const cloudWave = Math.sin((h / 24) * Math.PI * 2 + seed) * 8;
      const cloud = Math.min(95, Math.max(5, Math.round(dayCloudBase + cloudWave)));
      cloudArr.push(cloud);
      const hrPrecip = cloud > 78 ? Number(((cloud - 75) * 0.08).toFixed(1)) : 0;
      dailyPrecipSum += hrPrecip;
      precipArr.push(hrPrecip);
      wmoArr.push(cloud > 65 ? 3 : cloud > 35 ? 2 : cloud > 15 ? 1 : 0);
      capeArr.push(cloud > 55 ? 350 : 120);

      const pos = calculateSolarPosition({
        latitude,
        longitude,
        dateStr,
        minuteOfDay: h * 60 + 30,
        plantTimezone,
      });
      const inDaylight = h >= sunWin.startHour && h <= sunWin.endHour && pos.elevationDeg > 0.5;
      const clearGhi = inDaylight
        ? Math.pow(Math.sin((pos.elevationDeg * Math.PI) / 180), 1.35) * 940
        : 0;
      const cloudAtten = 1 - 0.65 * Math.pow(cloud / 100, 1.35);
      const ghi = Math.round(clearGhi * cloudAtten);
      const direct = Math.round(ghi * Math.max(0.2, 0.85 - cloud / 140));
      const gti = Math.round(ghi * tiltFactor);
      ghiArr.push(ghi);
      directArr.push(direct);
      gtiArr.push(gti);
    }

    dailyTime.push(dateStr);
    dSunrise.push(sunWin.sunriseIso);
    dSunset.push(sunWin.sunsetIso);
    dWmo.push(dayCode);
    dMin.push(24.2 + (seed % 3) * 0.4);
    dMax.push(32.5 + (seed % 4) * 0.5);
    dSun.push(Math.round(((sunWin.sunsetMinute - sunWin.sunriseMinute) / 60) * (1 - dayCloudBase / 200) * 3600));
    dPrecip.push(Number(dailyPrecipSum.toFixed(1)));
  }

  return {
    timezone: resolvePlantTimezone(plantTimezone),
    hourly: {
      time: hourlyTime,
      temperature_2m: tempArr,
      cloud_cover: cloudArr,
      precipitation: precipArr,
      shortwave_radiation: ghiArr,
      direct_radiation: directArr,
      global_tilted_irradiance: gtiArr,
      weather_code: wmoArr,
      cape: capeArr,
    },
    daily: {
      time: dailyTime,
      sunrise: dSunrise,
      sunset: dSunset,
      weather_code: dWmo,
      temperature_2m_max: dMax,
      temperature_2m_min: dMin,
      sunshine_duration: dSun,
      precipitation_sum: dPrecip,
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

function getWeatherCacheKey(config: PlantConfig, todayLocal: string): string {
  const coords = resolvePlantCoordinates(config.latitude, config.longitude);
  const tz = resolvePlantTimezone(config.plantTimezone);
  return `${coords.latitude.toFixed(4)}:${coords.longitude.toFixed(4)}:${config.panelTilt.toFixed(1)}:${config.panelAzimuth.toFixed(1)}:${tz}:${todayLocal}:v6`;
}

function getWeatherGeoPrefix(config: PlantConfig): string {
  const coords = resolvePlantCoordinates(config.latitude, config.longitude);
  const tz = resolvePlantTimezone(config.plantTimezone);
  return `${coords.latitude.toFixed(4)}:${coords.longitude.toFixed(4)}:${config.panelTilt.toFixed(1)}:${config.panelAzimuth.toFixed(1)}:${tz}:`;
}

export function isWeatherCacheStale(
  cached: { cacheKey: string; fetchedAt: Date } | null | undefined,
  config: PlantConfig
): boolean {
  const tz = resolvePlantTimezone(config.plantTimezone);
  const todayLocal = getIstParts(new Date(), tz).dateStr;
  const cacheKey = getWeatherCacheKey(config, todayLocal);
  if (!cached) return true;
  return (
    cached.cacheKey !== cacheKey ||
    Date.now() - cached.fetchedAt.getTime() >= 30 * 60 * 1000
  );
}

async function fetchOpenMeteoForecastRaw(config: PlantConfig): Promise<OpenMeteoRaw | null> {
  const coords = resolvePlantCoordinates(config.latitude, config.longitude);
  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${encodeURIComponent(String(coords.latitude))}` +
    `&longitude=${encodeURIComponent(String(coords.longitude))}` +
    `&hourly=temperature_2m,cloud_cover,precipitation,shortwave_radiation,direct_radiation,global_tilted_irradiance,weather_code,cape` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunshine_duration,sunrise,sunset,precipitation_sum` +
    `&tilt=${encodeURIComponent(String(config.panelTilt))}` +
    `&azimuth=${encodeURIComponent(String(config.panelAzimuth))}` +
    `&timezone=auto&past_days=30&forecast_days=7`;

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
      const raw = await fetchOpenMeteoForecastRaw(config);
      if (!raw) return;

      const resolvedTz = isValidTimeZone(raw.timezone)
        ? raw.timezone.trim()
        : resolvePlantTimezone(config.plantTimezone);
      const todayLocal = getIstParts(new Date(), resolvedTz).dateStr;
      const cacheKey = getWeatherCacheKey(
        { ...config, plantTimezone: resolvedTz },
        todayLocal
      );

      const now = new Date();
      await Promise.all([
        prisma.weatherCache.upsert({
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
        }),
        resolvedTz !== config.plantTimezone
          ? prisma.plantConfig
              .update({
                where: { userId: config.userId },
                data: { plantTimezone: resolvedTz },
              })
              .catch(() => undefined)
          : Promise.resolve(),
      ]);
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

  const plantCoords = resolvePlantCoordinates(config.latitude, config.longitude);
  let effectiveTimezone = resolvePlantTimezone(config.plantTimezone);
  let todayIst = getIstParts(new Date(), effectiveTimezone).dateStr;
  let cacheKey = getWeatherCacheKey(
    { ...config, plantTimezone: effectiveTimezone },
    todayIst
  );
  const geoPrefix = getWeatherGeoPrefix({
    ...config,
    plantTimezone: effectiveTimezone,
  });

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
      raw = buildFallbackOpenMeteo(
        todayIst,
        config.panelTilt,
        config.panelAzimuth,
        plantCoords.latitude,
        plantCoords.longitude,
        effectiveTimezone
      );
      isFallback = true;
      fetchedAt = new Date().toISOString();
    }

    if (!isFallback && isValidTimeZone(raw.timezone)) {
      const apiTz = raw.timezone.trim();
      if (apiTz !== effectiveTimezone || config.plantTimezone !== apiTz) {
        effectiveTimezone = apiTz;
        todayIst = getIstParts(new Date(), effectiveTimezone).dateStr;
        cacheKey = getWeatherCacheKey(
          { ...config, plantTimezone: effectiveTimezone },
          todayIst
        );
        pendingWrites.push(
          prisma.plantConfig.update({
            where: { userId },
            data: { plantTimezone: effectiveTimezone },
          })
        );
      }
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
  } else if (isValidTimeZone(raw.timezone)) {
    const apiTz = raw.timezone.trim();
    if (apiTz !== effectiveTimezone || (!isFallback && config.plantTimezone !== apiTz)) {
      effectiveTimezone = apiTz;
      todayIst = getIstParts(new Date(), effectiveTimezone).dateStr;
      if (!isFallback && config.plantTimezone !== apiTz) {
        pendingWrites.push(
          prisma.plantConfig.update({
            where: { userId },
            data: { plantTimezone: effectiveTimezone },
          })
        );
      }
    }
  }

  // Build sun windows per day from live Weather sunrise/sunset (astronomical fallback)
  const sunWindowByDate = new Map<string, SunWindowBounds>();
  const dailyList = raw.daily?.time ?? [];
  for (let i = 0; i < dailyList.length; i++) {
    const d = dailyList[i];
    sunWindowByDate.set(
      d,
      resolveSunWindow({
        sunriseIso: raw.daily?.sunrise?.[i],
        sunsetIso: raw.daily?.sunset?.[i],
        latitude: plantCoords.latitude,
        longitude: plantCoords.longitude,
        dateStr: d,
        plantTimezone: effectiveTimezone,
      })
    );
  }
  const getSunWin = (d: string) => {
    const existing = sunWindowByDate.get(d);
    if (existing) return existing;
    const computed = resolveSunWindow({
      latitude: plantCoords.latitude,
      longitude: plantCoords.longitude,
      dateStr: d,
      plantTimezone: effectiveTimezone,
    });
    sunWindowByDate.set(d, computed);
    return computed;
  };

  // Build hourly records (initially uncalibrated, then apply calibration)
  const times = raw.hourly.time;
  const uncalibratedByDate = new Map<string, number>();

  for (let i = 0; i < times.length; i++) {
    const timeIso = times[i];
    const dateStr = timeIso.slice(0, 10);
    const hour = Number(timeIso.slice(11, 13)) || 0;
    const sunWin = getSunWin(dateStr);
    const temp = raw.hourly.temperature_2m?.[i] ?? 29;
    const cloud = Math.round(raw.hourly.cloud_cover?.[i] ?? 20);
    const precip = Math.max(0, Number(raw.hourly.precipitation?.[i] ?? 0));
    const gti = raw.hourly.global_tilted_irradiance?.[i];
    const ghi = Number(raw.hourly.shortwave_radiation?.[i] ?? 0);
    const directRad = Number(raw.hourly.direct_radiation?.[i] ?? 0);
    const uncalW = computeWeatherSolarPowerW({
      dateStr,
      hour,
      sunWindow: sunWin,
      latitude: plantCoords.latitude,
      longitude: plantCoords.longitude,
      shortwaveWm2: ghi,
      directRadWm2: directRad,
      gtiWm2: gti,
      cloudCoverPct: cloud,
      precipitationMm: precip,
      tempC: temp,
      capacityKw: config.capacityKw,
      plantTimezone: effectiveTimezone,
    });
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
  const flatStormCheckPoints: Array<{
    dateStr: string;
    hour: number;
    timeLabel12h: string;
    weatherCode: number;
    capeJkg: number;
    precipitationMm: number;
    cloudCoverPct: number;
  }> = [];

  for (let i = 0; i < times.length; i++) {
    const timeIso = times[i];
    const dateStr = timeIso.slice(0, 10);
    const hour = Number(timeIso.slice(11, 13)) || 0;
    const sunWin = getSunWin(dateStr);
    const temp = Number((raw.hourly.temperature_2m?.[i] ?? 29).toFixed(1));
    const cloud = Math.round(raw.hourly.cloud_cover?.[i] ?? 20);
    const precip = Number(Math.max(0, Number(raw.hourly.precipitation?.[i] ?? 0)).toFixed(2));
    const capeJkg = Math.round(Math.max(0, Number(raw.hourly.cape?.[i] ?? 0)));
    const gti = raw.hourly.global_tilted_irradiance?.[i];
    const ghi = Math.max(0, Number(raw.hourly.shortwave_radiation?.[i] ?? 0));
    const directRad = Math.round(Math.max(0, Number(raw.hourly.direct_radiation?.[i] ?? 0)));
    const irradiance = Math.round(Math.max(0, Number(gti ?? ghi ?? directRad ?? 0)));
    const wmo = Number(raw.hourly.weather_code?.[i] ?? 1);
    const uncalW = computeWeatherSolarPowerW({
      dateStr,
      hour,
      sunWindow: sunWin,
      latitude: plantCoords.latitude,
      longitude: plantCoords.longitude,
      shortwaveWm2: ghi,
      directRadWm2: directRad,
      gtiWm2: gti,
      cloudCoverPct: cloud,
      precipitationMm: precip,
      tempC: temp,
      capacityKw: config.capacityKw,
      plantTimezone: effectiveTimezone,
    });
    const predW = Math.min(config.capacityKw * 1000, Math.round(uncalW * calFactor));

    const entry: HourlySolarWeather = {
      timeIso,
      dateStr,
      hour,
      timeLabel12h: formatHourMinute12h(hour, 0),
      tempC: temp,
      cloudCoverPct: cloud,
      precipitationMm: precip,
      capeJkg,
      irradianceWm2: irradiance,
      directRadiationWm2: directRad,
      predictedPowerW: predW,
      uncalibratedPowerW: uncalW,
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
    };

    flatStormCheckPoints.push({
      dateStr,
      hour,
      timeLabel12h: entry.timeLabel12h,
      weatherCode: wmo,
      capeJkg,
      precipitationMm: precip,
      cloudCoverPct: cloud,
    });

    const bucket = hourlyByDate.get(dateStr) ?? [];
    bucket.push(entry);
    hourlyByDate.set(dateStr, bucket);
  }

  const dailyTimes = raw.daily?.time ?? Array.from(hourlyByDate.keys()).sort();
  const dailySummaryAll: DailySolarForecast[] = [];

  for (let i = 0; i < dailyTimes.length; i++) {
    const dateStr = dailyTimes[i];
    const sunWin = getSunWin(dateStr);
    const allHours = hourlyByDate.get(dateStr) ?? [];
    const sunlitHours = allHours.filter(
      (h) => h.hour >= sunWin.startHour && h.hour <= sunWin.endHour
    );
    const avgCloud =
      sunlitHours.length > 0
        ? Math.round(sunlitHours.reduce((s, h) => s + h.cloudCoverPct, 0) / sunlitHours.length)
        : 20;
    const hourlyPrecipSum = allHours.reduce((s, h) => s + h.precipitationMm, 0);
    const dailyPrecipMm = Number(
      Math.max(0, Number(raw.daily?.precipitation_sum?.[i] ?? hourlyPrecipSum)).toFixed(1)
    );
    const predictedKwh = Number(
      sunlitHours.reduce((s, h) => s + h.predictedPowerW / 1000, 0).toFixed(2)
    );
    const uncalibratedKwh = Number(
      sunlitHours.reduce((s, h) => s + h.uncalibratedPowerW / 1000, 0).toFixed(2)
    );
    const peakInfo = buildDynamicPeakInfo(sunlitHours);
    const temps = allHours.map((h) => h.tempC);
    const tempMinC = Number((raw.daily?.temperature_2m_min?.[i] ?? Math.min(...temps, 24)).toFixed(1));
    const tempMaxC = Number((raw.daily?.temperature_2m_max?.[i] ?? Math.max(...temps, 33)).toFixed(1));
    const wmo = Number(raw.daily?.weather_code?.[i] ?? allHours[12]?.weatherCode ?? 1);
    const sunshineHours = Number(
      (
        (raw.daily?.sunshine_duration?.[i] ??
          (sunWin.sunsetMinute - sunWin.sunriseMinute) * 60) / 3600
      ).toFixed(1)
    );

    dailySummaryAll.push({
      date: dateStr,
      dayLabel: getDayLabel(dateStr, todayIst),
      shortDate: formatIstDateShort(dateStr),
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
      tempMinC,
      tempMaxC,
      avgCloudCoverPct: avgCloud,
      precipitationMm: dailyPrecipMm,
      sunshineHours,
      sunriseIso: sunWin.sunriseIso,
      sunsetIso: sunWin.sunsetIso,
      sunrise12h: sunWin.sunrise12h,
      sunset12h: sunWin.sunset12h,
      sunriseDecimalHour: sunWin.sunriseDecimalHour,
      sunsetDecimalHour: sunWin.sunsetDecimalHour,
      startHour: sunWin.startHour,
      endHour: sunWin.endHour,
      predictedKwh,
      uncalibratedKwh,
      peakPowerW: peakInfo.peakPowerW,
      peakTime12h: peakInfo.peakTime12h,
      peakWindow12h: peakInfo.peakWindow12h,
    });
  }

  const todaySunWindow = getSunWin(todayIst);
  const todayHourly = (hourlyByDate.get(todayIst) ?? []).filter(
    (h) => h.hour >= todaySunWindow.startHour && h.hour <= todaySunWindow.endHour
  );
  const hourlyByDateMap: Record<string, HourlySolarWeather[]> = {};
  for (const [dKey, hrs] of hourlyByDate) {
    const sw = getSunWin(dKey);
    hourlyByDateMap[dKey] = hrs.filter(
      (h) => h.hour >= sw.startHour && h.hour <= sw.endHour
    );
  }
  const todayCard = dailySummaryAll.find((d) => d.date === todayIst);
  const pastDaysSummary = dailySummaryAll.filter((d) => d.date < todayIst);
  const forecast7Days = dailySummaryAll.filter((d) => d.date >= todayIst).slice(0, 7);

  // Last day (<= today) with significant rainfall (> 3.0 mm) across Open-Meteo history
  const sigRainDays = dailySummaryAll.filter(
    (d) => d.date <= todayIst && d.precipitationMm > 3.0
  );
  const lastSignificantRainDate =
    sigRainDays.length > 0 ? sigRainDays[sigRainDays.length - 1].date : null;

  // Live thunderstorm & lightning surge risk (current hour + next 2 hours in plantTimezone)
  const nowIst = getIstParts(new Date(), effectiveTimezone);
  const nextHoursSlots: Array<{ dateStr: string; hour: number }> = [0, 1, 2].map((offset) => {
    const hTotal = nowIst.hour + offset;
    if (hTotal < 24) {
      return { dateStr: nowIst.dateStr, hour: hTotal };
    }
    return { dateStr: shiftIstDate(nowIst.dateStr, 1), hour: hTotal - 24 };
  });

  const matchingStormSlots = nextHoursSlots
    .map((slot, idx) => {
      const pt = flatStormCheckPoints.find(
        (p) => p.dateStr === slot.dateStr && p.hour === slot.hour
      );
      if (!pt) return null;
      const isThunderCode =
        pt.weatherCode === 95 || pt.weatherCode === 96 || pt.weatherCode === 99;
      const isConvectiveStorm =
        pt.capeJkg >= 1800 &&
        (pt.precipitationMm >= 2.0 ||
          (pt.weatherCode >= 80 && pt.cloudCoverPct >= 80));
      const isSevereCapOnly = pt.capeJkg >= 2600 && pt.cloudCoverPct >= 75;
      if (!isThunderCode && !isConvectiveStorm && !isSevereCapOnly) {
        return null;
      }
      return { ...pt, isCurrent: idx === 0, isThunderCode };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const primaryStorm = matchingStormSlots[0];
  const stormAlert: WeatherStormAlert = primaryStorm
    ? {
        active: true,
        currentRisk: matchingStormSlots.some((s) => s.isCurrent),
        forecastWithin2h: matchingStormSlots.some((s) => !s.isCurrent),
        severity: matchingStormSlots.some((s) => s.isThunderCode)
          ? "critical"
          : "warning",
        weatherCode: Math.max(...matchingStormSlots.map((s) => s.weatherCode)),
        capeJkg: Math.max(...matchingStormSlots.map((s) => s.capeJkg)),
        precipitationMm: Number(
          Math.max(...matchingStormSlots.map((s) => s.precipitationMm)).toFixed(1)
        ),
        windowLabel12h:
          matchingStormSlots.length > 1
            ? `${matchingStormSlots[0].timeLabel12h} – ${
                matchingStormSlots[matchingStormSlots.length - 1].timeLabel12h
              }`
            : primaryStorm.timeLabel12h,
        reason: primaryStorm.isThunderCode
          ? `Thunderstorm WMO ${primaryStorm.weatherCode} (${primaryStorm.timeLabel12h})`
          : `High convective storm instability (CAPE ${primaryStorm.capeJkg} J/kg)`,
      }
    : {
        active: false,
        currentRisk: false,
        forecastWithin2h: false,
        severity: "none",
        weatherCode: 0,
        capeJkg: 0,
        precipitationMm: 0,
        windowLabel12h: "",
        reason: "",
      };

  return {
    fetchedAt,
    isFallback,
    location: {
      latitude: plantCoords.latitude,
      longitude: plantCoords.longitude,
      panelTilt: config.panelTilt,
      panelAzimuth: config.panelAzimuth,
    },
    efficiencyCalFactor: calFactor,
    timezone: effectiveTimezone,
    todayDate: todayIst,
    todaySunWindow,
    todayPredictedKwh: todayCard?.predictedKwh ?? 0,
    todayAvgCloudCoverPct: todayCard?.avgCloudCoverPct ?? 20,
    todayPeakPowerW: todayCard?.peakPowerW ?? 0,
    todayPeakTime12h: todayCard?.peakTime12h ?? "--:--",
    todayPeakWindow12h: todayCard?.peakWindow12h ?? "--",
    lastSignificantRainDate,
    stormAlert,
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
  panelAzimuth: number,
  latitude: number,
  longitude: number,
  plantTimezone?: string | null
): { hours: HourlySolarWeather[]; summary: DailySolarForecast } {
  const safeRaw = raw?.hourly?.time?.length
    ? raw
    : buildFallbackOpenMeteo(
        dateStr,
        panelTilt,
        panelAzimuth,
        latitude,
        longitude,
        plantTimezone
      );

  const sunWin = resolveSunWindow({
    sunriseIso: safeRaw.daily?.sunrise?.[0],
    sunsetIso: safeRaw.daily?.sunset?.[0],
    latitude,
    longitude,
    dateStr,
    plantTimezone,
  });

  const hours: HourlySolarWeather[] = [];
  for (let i = 0; i < safeRaw.hourly.time.length; i++) {
    const timeIso = safeRaw.hourly.time[i];
    if (!timeIso.startsWith(dateStr)) continue;
    const hour = Number(timeIso.slice(11, 13)) || 0;
    if (hour < sunWin.startHour || hour > sunWin.endHour) continue;

    const temp = Number((safeRaw.hourly.temperature_2m?.[i] ?? 29).toFixed(1));
    const cloud = Math.round(safeRaw.hourly.cloud_cover?.[i] ?? 20);
    const precip = Number(Math.max(0, Number(safeRaw.hourly.precipitation?.[i] ?? 0)).toFixed(2));
    const gti = safeRaw.hourly.global_tilted_irradiance?.[i];
    const ghi = Math.max(0, Number(safeRaw.hourly.shortwave_radiation?.[i] ?? 0));
    const directRad = Math.round(Math.max(0, Number(safeRaw.hourly.direct_radiation?.[i] ?? 0)));
    const irradiance = Math.round(Math.max(0, Number(gti ?? ghi ?? directRad ?? 0)));
    const wmo = Number(safeRaw.hourly.weather_code?.[i] ?? 1);
    const uncalW = computeWeatherSolarPowerW({
      dateStr,
      hour,
      sunWindow: sunWin,
      latitude,
      longitude,
      shortwaveWm2: ghi,
      directRadWm2: directRad,
      gtiWm2: gti,
      cloudCoverPct: cloud,
      precipitationMm: precip,
      tempC: temp,
      capacityKw,
      plantTimezone,
    });
    const predW = Math.min(capacityKw * 1000, Math.round(uncalW * calFactor));

    hours.push({
      timeIso,
      dateStr,
      hour,
      timeLabel12h: formatHourMinute12h(hour, 0),
      tempC: temp,
      cloudCoverPct: cloud,
      precipitationMm: precip,
      irradianceWm2: irradiance,
      directRadiationWm2: directRad,
      predictedPowerW: predW,
      uncalibratedPowerW: uncalW,
      weatherCode: wmo,
      weatherLabel: describeWmoCode(wmo),
    });
  }

  hours.sort((a, b) => a.hour - b.hour);
  const avgCloud =
    hours.length > 0
      ? Math.round(hours.reduce((s, h) => s + h.cloudCoverPct, 0) / hours.length)
      : 20;
  const predictedKwh = Number(
    hours.reduce((s, h) => s + h.predictedPowerW / 1000, 0).toFixed(2)
  );
  const uncalibratedKwh = Number(
    hours.reduce((s, h) => s + h.uncalibratedPowerW / 1000, 0).toFixed(2)
  );
  const peakInfo = buildDynamicPeakInfo(hours);
  const temps = hours.map((h) => h.tempC);
  const tempMinC = Number(
    (safeRaw.daily?.temperature_2m_min?.[0] ?? Math.min(...temps, 24)).toFixed(1)
  );
  const tempMaxC = Number(
    (safeRaw.daily?.temperature_2m_max?.[0] ?? Math.max(...temps, 33)).toFixed(1)
  );
  const wmo = Number(
    safeRaw.daily?.weather_code?.[0] ??
      hours[Math.floor(hours.length / 2)]?.weatherCode ??
      1
  );
  const sunshineHours = Number(
    (
      (safeRaw.daily?.sunshine_duration?.[0] ??
        (sunWin.sunsetMinute - sunWin.sunriseMinute) * 60) / 3600
    ).toFixed(1)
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
      precipitationMm: Number(
        Math.max(
          0,
          Number(
            safeRaw.daily?.precipitation_sum?.[0] ??
              hours.reduce((s, h) => s + h.precipitationMm, 0)
          )
        ).toFixed(1)
      ),
      sunshineHours,
      sunriseIso: sunWin.sunriseIso,
      sunsetIso: sunWin.sunsetIso,
      sunrise12h: sunWin.sunrise12h,
      sunset12h: sunWin.sunset12h,
      sunriseDecimalHour: sunWin.sunriseDecimalHour,
      sunsetDecimalHour: sunWin.sunsetDecimalHour,
      startHour: sunWin.startHour,
      endHour: sunWin.endHour,
      predictedKwh,
      uncalibratedKwh,
      peakPowerW: peakInfo.peakPowerW,
      peakTime12h: peakInfo.peakTime12h,
      peakWindow12h: peakInfo.peakWindow12h,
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
  const plantCoords = resolvePlantCoordinates(config.latitude, config.longitude);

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
      `?latitude=${encodeURIComponent(String(plantCoords.latitude))}` +
      `&longitude=${encodeURIComponent(String(plantCoords.longitude))}` +
      `&start_date=${encodeURIComponent(selectedDate)}` +
      `&end_date=${encodeURIComponent(selectedDate)}` +
      `&hourly=temperature_2m,cloud_cover,precipitation,shortwave_radiation,direct_radiation,global_tilted_irradiance,weather_code` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunshine_duration,sunrise,sunset,precipitation_sum` +
      `&tilt=${encodeURIComponent(String(config.panelTilt))}` +
      `&azimuth=${encodeURIComponent(String(config.panelAzimuth))}` +
      `&timezone=auto`;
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
    config.panelAzimuth,
    plantCoords.latitude,
    plantCoords.longitude,
    weather.timezone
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
