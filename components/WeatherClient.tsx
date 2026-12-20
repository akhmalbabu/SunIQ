"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudRain,
  CloudSun,
  Droplets,
  RefreshCw,
  Send,
  Sparkles,
  Sun,
  Thermometer,
  Zap,
} from "lucide-react";
import { MetricCard } from "@/components/MetricCard";
import { PageLoader } from "@/components/PageLoader";
import { AutonomousHourlyReportSection } from "@/components/AutonomousHourlyReportSection";
import { SmartApplianceAdvisorCard } from "@/components/SmartApplianceAdvisorCard";
import { PanelCleaningPill } from "@/components/PanelCleaningPill";
import { LightningSafetyBanner } from "@/components/LightningSafetyBanner";
import { MonthlyPdfReportTrigger } from "@/components/MonthlyPdfReportTrigger";
import { useLiveTelemetry } from "@/components/LiveTelemetryProvider";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { mergeLivePointChronological } from "@/lib/live-chart-merge";
import {
  computeSunriseSunsetForDate,
  resolvePlantCoordinates,
} from "@/lib/sun-astronomy";
import type { PanelCleaningStatus } from "@/lib/smart-features";
import type { ShadowProfilerResult } from "@/lib/shadow-profiler";
import type {
  HourlySolarWeather,
  WeatherStormAlert,
} from "@/lib/weather-service";
import { getIstParts, shiftIstDate } from "@/lib/time";

interface HourlyWeatherPoint {
  timeIso: string;
  hour: number;
  timeLabel12h: string;
  tempC: number;
  cloudCoverPct: number;
  irradianceWm2: number;
  predictedPowerW: number;
  actualPowerW?: number | null;
  weatherLabel: string;
}

interface MergedWeatherCurvePoint {
  timeKey: string;
  hour: number;
  timeLabel12h: string;
  tempC: number;
  cloudCoverPct: number;
  irradianceWm2: number;
  predictedPowerW: number;
  actualPowerW: number | null;
}

interface DailyForecastItem {
  date: string;
  dayLabel: string;
  shortDate: string;
  weatherCode: number;
  weatherLabel: string;
  tempMinC: number;
  tempMaxC: number;
  avgCloudCoverPct: number;
  sunrise12h?: string;
  sunset12h?: string;
  startHour?: number;
  endHour?: number;
  predictedKwh: number;
  peakPowerW: number;
  peakTime12h?: string;
  peakWindow12h: string;
}

interface SmartAdvisorCard {
  id: string;
  category: "appliance" | "voltage" | "weather" | "cleaning";
  severity: "positive" | "warning" | "alert";
  title: string;
  message: string;
  windowLabel?: string;
}

interface WeatherApiResponse {
  weather: {
    fetchedAt: string;
    isFallback: boolean;
    location: {
      latitude: number;
      longitude: number;
      panelTilt: number;
      panelAzimuth: number;
    };
    efficiencyCalFactor: number;
    timezone?: string;
    todaySunWindow?: {
      startHour: number;
      endHour: number;
      sunrise12h: string;
      sunset12h: string;
    };
    todayPredictedKwh: number;
    todayAvgCloudCoverPct: number;
    todayPeakPowerW: number;
    todayPeakTime12h?: string;
    todayPeakWindow12h: string;
    stormAlert?: WeatherStormAlert;
    todayHourly: HourlySolarWeather[];
    forecast7Days: DailyForecastItem[];
  };
  panelCleaning?: PanelCleaningStatus;
  shadowProfile?: ShadowProfilerResult;
  advisorCards: SmartAdvisorCard[];
  chartSeries: Array<{
    timeKey: string;
    actualPowerW: number | null;
  }>;
  mergedCurve?: MergedWeatherCurvePoint[];
  navigation?: {
    selectedDate: string;
    todayDate: string;
    maxForecastDate: string;
    isToday: boolean;
    isFuture: boolean;
    selectedDateLabel: string;
  };
  selectedHourly?: HourlyWeatherPoint[];
  selectedSummary?: DailyForecastItem;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  technicalInfo?: string;
}

const QUICK_PROMPTS = [
  "When should I run washing machine or water pump today?",
  "How is my 264V grid health & KSEB bill?",
  "ഇന്ന് സോളാർ ഉത്പാദനം എങ്ങനെയുണ്ട്? മഴയുണ്ടോ?",
  "ഈ മാസത്തെ KSEB ബിൽ ബാലൻസ് എത്രയാണ്?",
];

function WeatherIcon({ code }: { code: number }) {
  if (code >= 61 || code >= 80) {
    return <CloudRain className="h-4 w-4 text-sky-500" />;
  }
  if (code >= 3) {
    return <Cloud className="h-4 w-4 text-slate-500 dark:text-zinc-400" />;
  }
  if (code === 2 || code === 1) {
    return <CloudSun className="h-4 w-4 text-amber-500" />;
  }
  return <Sun className="h-4 w-4 text-amber-500" />;
}

const DEFAULT_CHAT_MESSAGES: ChatMessage[] = [
  {
    id: "welcome",
    role: "assistant",
    content: "Ask in English or മലയാളം about your live generation, 264V voltage, weather, or KSEB bill.",
  },
];

export default function WeatherAndAiPage() {
  const { user } = useAuth();
  const userId = user?.id;
  const { liveData } = useLiveTelemetry();

  const initialSavedDate = getClientCache<string>(userId, "ui:weather:date");
  const initialCached = getClientCache<WeatherApiResponse>(
    userId,
    `weather:${initialSavedDate ?? "today"}`
  );
  const initialMessages =
    getClientCache<ChatMessage[]>(userId, "weather:chat:messages") ??
    DEFAULT_CHAT_MESSAGES;
  const initialModel =
    getClientCache<string>(userId, "weather:chat:model") ?? "gemini-3.8-flash";

  const [data, setData] = useState<WeatherApiResponse | null>(initialCached);
  const [selectedDate, setSelectedDate] = useState<string | null>(
    initialSavedDate ?? initialCached?.navigation?.selectedDate ?? null
  );
  const [loading, setLoading] = useState(!initialCached);
  const [chartLoading, setChartLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [inputText, setInputText] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [activeModel, setActiveModel] = useState(initialModel);
  const [openTechId, setOpenTechId] = useState<string | null>(null);
  const msgCounterRef = useRef(initialMessages.length + 1);

  const loadWeather = useCallback(
    async (options?: { date?: string | null; force?: boolean }) => {
      const targetDate = options?.date ?? null;
      const force = Boolean(options?.force);
      const cacheKey = `weather:${targetDate ?? "today"}`;

      try {
        const query = targetDate ? `?date=${encodeURIComponent(targetDate)}` : "";
        const json = await fetchWithClientCache<WeatherApiResponse | null>(
          userId,
          cacheKey,
          async () => {
            const res = await fetch(`/api/weather${query}`, {
              method: force ? "POST" : "GET",
              cache: "no-store",
            });
            if (!res.ok) return null;
            return (await res.json()) as WeatherApiResponse;
          }
        );

        if (json) {
          setData(json);
          if (json.navigation?.selectedDate) {
            setClientCache(userId, "ui:weather:date", json.navigation.selectedDate);
            setClientCache(userId, `weather:${json.navigation.selectedDate}`, json);
            if (json.navigation.isToday) {
              setClientCache(userId, "weather:today", json);
            }
            setSelectedDate(json.navigation.selectedDate);
          }
        }
      } finally {
        setLoading(false);
        setChartLoading(false);
        setRefreshing(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadWeather({ date: initialSavedDate, force: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadWeather]);

  const sendChat = async (prompt?: string) => {
    const text = (prompt ?? inputText).trim();
    if (!text || chatBusy) return;

    const nextSeq = msgCounterRef.current;
    msgCounterRef.current += 1;

    const userMsg: ChatMessage = {
      id: `u-${nextSeq}`,
      role: "user",
      content: text,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setClientCache(userId, "weather:chat:messages", nextHistory);
    if (!prompt) setInputText("");
    setChatBusy(true);

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const json = (await res.json()) as {
        modelUsed?: string;
        reply?: string;
        error?: string;
        technicalInfo?: string;
      };
      if (json.modelUsed) {
        setActiveModel(json.modelUsed);
        setClientCache(userId, "weather:chat:model", json.modelUsed);
      }

      const replySeq = msgCounterRef.current;
      msgCounterRef.current += 1;
      setMessages((prev) => {
        const updated: ChatMessage[] = [
          ...prev,
          {
            id: `a-${replySeq}`,
            role: "assistant",
            content:
              json.reply ||
              json.error ||
              "Could not reach Gemini AI right now. Check API key in Settings.",
            technicalInfo: json.technicalInfo,
          },
        ];
        setClientCache(userId, "weather:chat:messages", updated);
        return updated;
      });
    } catch {
      const errSeq = msgCounterRef.current;
      msgCounterRef.current += 1;
      setMessages((prev) => {
        const updated: ChatMessage[] = [
          ...prev,
          {
            id: `a-${errSeq}`,
            role: "assistant",
            content: "Network issue reaching AI service.",
          },
        ];
        setClientCache(userId, "weather:chat:messages", updated);
        return updated;
      });
    } finally {
      setChatBusy(false);
    }
  };

  if (loading || !data) {
    return <PageLoader cards={3} />;
  }

  const { weather, advisorCards, chartSeries } = data;
  const activeDate = data.navigation?.selectedDate ?? "";
  const todayDate = data.navigation?.todayDate ?? activeDate;
  const maxForecastDate = data.navigation?.maxForecastDate ?? todayDate;
  const isTodayDate = Boolean(data.navigation?.isToday);
  const isFutureDate = Boolean(data.navigation?.isFuture);
  const activeDateLabel = data.navigation?.selectedDateLabel ?? "Today";
  const activeHourly = data.selectedHourly ?? weather.todayHourly;
  const activeSummary = data.selectedSummary;

  const astroFallbackWin = computeSunriseSunsetForDate({
    ...resolvePlantCoordinates(weather.location.latitude, weather.location.longitude),
    dateStr: activeDate || todayDate || getIstParts(new Date(), weather.timezone).dateStr,
    plantTimezone: weather.timezone,
  });
  const activeStartHour =
    activeSummary?.startHour ??
    weather.todaySunWindow?.startHour ??
    astroFallbackWin.startHour;
  const activeEndHour =
    activeSummary?.endHour ??
    weather.todaySunWindow?.endHour ??
    astroFallbackWin.endHour;

  const baseMerged: MergedWeatherCurvePoint[] = data.mergedCurve?.length
    ? data.mergedCurve
    : (() => {
        const hourlyActualMap = new Map<number, number[]>();
        for (const pt of chartSeries) {
          if (pt.actualPowerW !== null) {
            const hr = Number(pt.timeKey.slice(0, 2));
            const arr = hourlyActualMap.get(hr) ?? [];
            arr.push(pt.actualPowerW);
            hourlyActualMap.set(hr, arr);
          }
        }
        return activeHourly
          .filter((h) => h.hour >= activeStartHour && h.hour <= activeEndHour)
          .map((h) => {
            const actualSamples = isFutureDate ? undefined : hourlyActualMap.get(h.hour);
            const actualPowerW =
              actualSamples && actualSamples.length > 0
                ? Math.round(
                    actualSamples.reduce((s, v) => s + v, 0) / actualSamples.length
                  )
                : null;
            return {
              timeKey: `${String(h.hour).padStart(2, "0")}:00`,
              hour: h.hour,
              timeLabel12h: h.timeLabel12h,
              tempC: h.tempC,
              cloudCoverPct: h.cloudCoverPct,
              irradianceWm2: h.irradianceWm2,
              predictedPowerW: h.predictedPowerW,
              actualPowerW,
            };
          });
      })();

  const liveOverlay = liveData && liveData.ok && !liveData.stale ? liveData : null;
  const hourlyMerged =
    isTodayDate && liveOverlay && liveOverlay.dateStr === activeDate
      ? mergeLivePointChronological(
          baseMerged,
          liveOverlay.minuteKey,
          activeStartHour * 60,
          Math.min(23 * 60 + 59, activeEndHour * 60),
          ({ prev, next }) => {
            const ref = prev ?? next;
            const lerp = (a: number | undefined, b: number | undefined, fb: number) =>
              a !== undefined && b !== undefined ? (a + b) / 2 : a ?? b ?? fb;
            return {
              timeKey: liveOverlay.minuteKey,
              hour: Number(liveOverlay.minuteKey.slice(0, 2)),
              timeLabel12h: liveOverlay.timeLabel,
              tempC: Number(lerp(prev?.tempC, next?.tempC, 28).toFixed(1)),
              cloudCoverPct: Math.round(
                lerp(prev?.cloudCoverPct, next?.cloudCoverPct, 20)
              ),
              irradianceWm2: Math.round(
                lerp(prev?.irradianceWm2, next?.irradianceWm2, 0)
              ),
              predictedPowerW: Math.round(
                lerp(prev?.predictedPowerW, next?.predictedPowerW, ref?.predictedPowerW ?? 0)
              ),
              actualPowerW: liveOverlay.metrics.generationPowerW,
            };
          },
          (existing) => ({
            ...existing,
            actualPowerW: liveOverlay.metrics.generationPowerW,
          })
        )
      : baseMerged;

  const handleStepWeatherDate = (deltaDays: number) => {
    const base = selectedDate || activeDate || todayDate;
    if (!base) return;
    const next = shiftIstDate(base, deltaDays);
    if (next > maxForecastDate) return;
    setClientCache(userId, "ui:weather:date", next);
    const cached = getClientCache<WeatherApiResponse>(userId, `weather:${next}`);
    if (cached) setData(cached);
    else setChartLoading(true);
    setSelectedDate(next);
    void loadWeather({ date: next, force: false });
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-zinc-50">
          Weather &amp; AI
        </h1>

        <button
          type="button"
          onClick={() => {
            setRefreshing(true);
            void loadWeather({ date: selectedDate, force: true });
          }}
          disabled={refreshing}
          className="liquid-press inline-flex items-center gap-1.5 rounded-xl liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-emerald-600 ${refreshing ? "animate-spin" : ""}`} />
          <span>{refreshing ? "Updating" : "Refresh"}</span>
        </button>
      </div>

      {/* Thunderstorm Lightning Safety Banner + Panel Cleaning & Health Status */}
      <LightningSafetyBanner stormAlert={weather.stormAlert} />

      {data.panelCleaning && (
        <PanelCleaningPill
          status={data.panelCleaning}
          plantTimezone={weather.timezone}
          onCleaned={() => void loadWeather({ date: selectedDate, force: true })}
        />
      )}

      {data.shadowProfile && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium tabular-nums">
          {data.shadowProfile.panelHealthPct !== null && (
            <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              {data.shadowProfile.panelHealthLabel}
            </span>
          )}
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 ${
              data.shadowProfile.hasRecurringShading
                ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "border-slate-300/60 dark:border-white/10 liquid-subcard text-slate-600 dark:text-zinc-300"
            }`}
          >
            {data.shadowProfile.statusBadge}
          </span>
        </div>
      )}

      {/* Top Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch">
        <MetricCard
          label="Cloud Cover"
          value={`${activeSummary?.avgCloudCoverPct ?? weather.todayAvgCloudCoverPct}%`}
          statusLine={activeSummary?.weatherLabel ?? "Clear sky"}
          icon={<Cloud className="h-3.5 w-3.5 text-slate-500" />}
        />

        <MetricCard
          label="AI Calibration"
          value={`${weather.efficiencyCalFactor.toFixed(2)}×`}
          statusLine={`Tilt ${weather.location.panelTilt}°`}
          icon={<Sparkles className="h-3.5 w-3.5 text-emerald-600" />}
        />

        <MetricCard
          label={`Peak Sun (${activeSummary?.peakTime12h ?? weather.todayPeakTime12h ?? "Peak"})`}
          value={activeSummary?.peakWindow12h ?? weather.todayPeakWindow12h}
          statusLine={`~${(activeSummary?.peakPowerW ?? weather.todayPeakPowerW).toLocaleString("en-IN")}W · ${(activeSummary?.predictedKwh ?? weather.todayPredictedKwh).toFixed(1)} kWh (${activeSummary?.sunrise12h ?? weather.todaySunWindow?.sunrise12h ?? ""}–${activeSummary?.sunset12h ?? weather.todaySunWindow?.sunset12h ?? ""})`}
          valueToneClass="text-emerald-600 dark:text-emerald-400"
          icon={<Sun className="h-3.5 w-3.5 text-amber-500" />}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      {/* Hourly Weather & Solar Prediction Curve + Date Bar */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 rounded-xl liquid-subcard px-2.5 py-2">
          <button
            type="button"
            onClick={() => handleStepWeatherDate(-1)}
            disabled={chartLoading}
            className="liquid-press inline-flex items-center gap-1 rounded-lg liquid-subcard disabled:opacity-50 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Previous</span>
          </button>

          <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-100 tabular-nums truncate px-1 text-center">
            {chartLoading ? "Loading..." : `${activeDateLabel}${isFutureDate ? " · Forecast" : ""}`}
          </span>

          <button
            type="button"
            onClick={() => handleStepWeatherDate(1)}
            disabled={chartLoading || activeDate >= maxForecastDate}
            className="liquid-press inline-flex items-center gap-1 rounded-lg liquid-subcard disabled:opacity-40 disabled:pointer-events-none px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50">
            Hourly Solar Curve
          </h2>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600 dark:text-zinc-300">
            {!isFutureDate && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                Actual
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 border-t-2 border-dashed border-amber-500" />
              Predicted
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 bg-sky-500" />
              Cloud %
            </span>
          </div>
        </div>

        <div className="w-full min-w-0 overflow-hidden h-[230px] sm:h-[290px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={hourlyMerged} margin={{ top: 8, right: 6, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id="weatherPredGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
              <XAxis
                dataKey="timeLabel12h"
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
                minTickGap={34}
              />
              <YAxis
                yAxisId="power"
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
                domain={[0, 5600]}
                tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`)}
              />
              <YAxis
                yAxisId="pct"
                orientation="right"
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "rgba(12, 18, 30, 0.92)",
                  border: "1px solid rgba(255, 255, 255, 0.14)",
                  borderRadius: "12px",
                  fontSize: "11px",
                  color: "#F4F4F5",
                }}
                formatter={(value, name) => {
                  if (value === null || value === undefined) return ["—", String(name)];
                  if (name === "Cloud Cover") return [`${value}%`, String(name)];
                  if (name === "Irradiance") return [`${value} W/m²`, String(name)];
                  if (name === "Temp") return [`${value} °C`, String(name)];
                  return [`${Math.round(Number(value)).toLocaleString("en-IN")} W`, String(name)];
                }}
              />
              <Area
                yAxisId="power"
                type="monotone"
                dataKey="actualPowerW"
                name="Actual Output"
                stroke="#059669"
                strokeWidth={2.2}
                fill="url(#weatherPredGrad)"
                connectNulls={false}
                dot={false}
                activeDot={{ r: 4 }}
              />
              <Line
                yAxisId="power"
                type="monotone"
                dataKey="predictedPowerW"
                name="Predicted Output"
                stroke="#F59E0B"
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={false}
                activeDot={{ r: 4 }}
              />
              <Line
                yAxisId="pct"
                type="monotone"
                dataKey="cloudCoverPct"
                name="Cloud Cover"
                stroke="#0EA5E9"
                strokeWidth={1.6}
                dot={false}
                activeDot={{ r: 4 }}
              />
              <Line
                yAxisId="power"
                type="monotone"
                dataKey="irradianceWm2"
                name="Irradiance"
                stroke="#94A3B8"
                strokeWidth={1}
                strokeOpacity={0.5}
                dot={false}
                activeDot={{ r: 4 }}
              />
              <Line
                yAxisId="pct"
                type="monotone"
                dataKey="tempC"
                name="Temp"
                stroke="#F97316"
                strokeWidth={1}
                strokeOpacity={0.65}
                dot={false}
                activeDot={{ r: 4 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* 7-Day Solar Forecast */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 mb-3">
          7-Day Forecast
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 items-stretch">
          {weather.forecast7Days.map((day) => (
            <div
              key={day.date}
              className="rounded-xl liquid-subcard p-3 flex flex-col justify-between gap-1.5"
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate">
                    {day.dayLabel}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-zinc-400">
                    {day.shortDate}
                  </div>
                </div>
                <WeatherIcon code={day.weatherCode} />
              </div>

              <div className="text-base sm:text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {day.predictedKwh.toFixed(1)} kWh
              </div>

              <div className="flex items-center justify-between text-[10px] text-slate-600 dark:text-zinc-400 tabular-nums">
                <span className="inline-flex items-center gap-0.5">
                  <Cloud className="h-3 w-3" /> {day.avgCloudCoverPct}%
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <Thermometer className="h-3 w-3" /> {day.tempMaxC.toFixed(0)}°
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Standalone Smart Appliance Window Advisor */}
      <SmartApplianceAdvisorCard
        userId={userId}
        todayHourly={weather.todayHourly}
        sunWindow={weather.todaySunWindow}
        livePowerW={liveOverlay ? liveOverlay.metrics.generationPowerW : 0}
        plantTimezone={weather.timezone}
      />

      {/* Built-in Smart AI Advisor */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              Smart Advisor
            </h2>
          </div>
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
            Live Rule Engine
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
          {advisorCards.map((card) => {
            const ringClass =
              card.severity === "alert"
                ? "ring-1 ring-red-500/35"
                : card.severity === "warning"
                ? "ring-1 ring-amber-500/35"
                : "";

            const Icon =
              card.category === "cleaning"
                ? Droplets
                : card.category === "weather"
                ? CloudSun
                : Zap;

            return (
              <div
                key={card.id}
                className={`h-full rounded-2xl liquid-card ${ringClass} p-3.5 sm:p-4 flex flex-col justify-between gap-2`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      card.severity === "alert"
                        ? "text-red-600"
                        : card.severity === "warning"
                        ? "text-amber-500"
                        : "text-emerald-600"
                    }`}
                  />
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate">
                    {card.title}
                  </h3>
                </div>

                <p className="text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
                  {card.message}
                </p>

                {card.windowLabel && (
                  <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {card.windowLabel}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Interactive Gemini AI Solar Chat */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              Solar AI Chat (English &amp; മലയാളം)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MonthlyPdfReportTrigger compact />
            <span className="rounded-full liquid-subcard px-2.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-zinc-300">
              {activeModel}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => sendChat(q)}
              disabled={chatBusy}
              className="liquid-press rounded-full liquid-subcard hover:border-emerald-500/40 px-2.5 py-1 text-[11px] text-slate-700 dark:text-zinc-300 text-left"
            >
              {q}
            </button>
          ))}
        </div>

        <div className="space-y-2.5 max-h-[320px] overflow-y-auto rounded-xl liquid-subcard p-3">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${
                m.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === "user"
                    ? "bg-emerald-600 text-white"
                    : "liquid-card text-slate-800 dark:text-zinc-200"
                }`}
              >
                {m.content}

                {m.technicalInfo && (
                  <div className="mt-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenTechId(openTechId === m.id ? null : m.id)
                      }
                      className="text-[11px] font-medium text-slate-500 hover:underline"
                    >
                      {openTechId === m.id ? "Hide Info" : "Technical Info"}
                    </button>
                    {openTechId === m.id && (
                      <div className="mt-1 rounded-lg liquid-subcard p-2 font-mono text-[10px] break-all">
                        {m.technicalInfo}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {chatBusy && (
            <div className="text-xs text-slate-500 dark:text-zinc-400">
              Thinking...
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendChat();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Ask in English or മലയാളം..."
            className="flex-1 min-w-0 rounded-xl liquid-subcard px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
          <button
            type="submit"
            disabled={chatBusy || !inputText.trim()}
            className="liquid-press inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium px-3.5 py-2 shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Ask</span>
          </button>
        </form>
      </section>

      {/* Autonomous Hourly AI Diagnostic Report */}
      <AutonomousHourlyReportSection />
    </div>
  );
}
