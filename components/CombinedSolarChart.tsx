"use client";

import Link from "next/link";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface CombinedChartPoint {
  timeKey: string;
  timeLabel: string;
  actualPowerW: number | null;
  predictedPowerW: number;
  gridVoltageV: number | null;
  voltageThresholdV: number;
}

interface CombinedSolarChartProps {
  data: CombinedChartPoint[];
  voltageThresholdV?: number;
  capacityKw?: number;
}

export function CombinedSolarChart({
  data,
  voltageThresholdV = 264,
  capacityKw = 5,
}: CombinedSolarChartProps) {
  const maxPointW = data.reduce(
    (max, p) => Math.max(max, p.actualPowerW ?? 0, p.predictedPowerW ?? 0),
    0
  );
  const powerDomainMax = Math.max(
    1000,
    Math.ceil(Math.max(maxPointW * 1.1, capacityKw * 1000 * 1.05) / 500) * 500
  );

  return (
    <section
      aria-label="Solar Generation and Grid Voltage Chart"
      className="rounded-xl liquid-card p-4 sm:p-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Solar Generation &amp; Grid Voltage
          </h2>
          <Link
            href="/grid-voltage"
            className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
          >
            Open Grid Voltage →
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            Solar (kW)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-slate-400" />
            Forecast
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-emerald-500" />
            Grid (V)
          </span>
          <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-red-500" />
            {voltageThresholdV.toFixed(0)}V Limit
          </span>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="h-[220px] rounded-lg liquid-subcard flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
          No generation telemetry recorded for this date yet.
        </div>
      ) : (
        <div className="w-full min-w-0 overflow-hidden h-[240px] sm:h-[300px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={data}
              margin={{ top: 8, right: 6, left: -12, bottom: 0 }}
            >
              <defs>
                <linearGradient id="solarAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="rgba(148,163,184,0.16)"
                vertical={false}
              />
              <XAxis
                dataKey="timeLabel"
                tick={{ fontSize: 10, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
                minTickGap={34}
              />
              <YAxis
                yAxisId="power"
                tick={{ fontSize: 10, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                domain={[0, powerDomainMax]}
                tickFormatter={(v) => `${(Number(v) / 1000).toFixed(1)}k`}
              />
              <YAxis
                yAxisId="voltage"
                orientation="right"
                tick={{ fontSize: 10, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                domain={[200, Math.max(280, Math.ceil((voltageThresholdV + 10) / 10) * 10)]}
                tickFormatter={(v) => `${v}V`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0f1623",
                  border: "1px solid rgba(148, 163, 184, 0.22)",
                  borderRadius: "10px",
                  fontSize: "11px",
                  color: "#f1f5f9",
                }}
                formatter={(value, name) => {
                  if (value === null || value === undefined) return ["—", String(name)];
                  if (name === "Grid Voltage") {
                    return [`${Number(value).toFixed(1)} V`, String(name)];
                  }
                  return [`${(Number(value) / 1000).toFixed(2)} kW`, String(name)];
                }}
              />
              <ReferenceLine
                yAxisId="voltage"
                y={voltageThresholdV}
                stroke="#ef4444"
                strokeDasharray="4 4"
                strokeWidth={1.5}
              />
              <Area
                yAxisId="power"
                type="monotone"
                dataKey="actualPowerW"
                name="Solar Output"
                stroke="#f59e0b"
                strokeWidth={2.2}
                fill="url(#solarAreaGrad)"
                connectNulls={false}
                dot={false}
                activeDot={{ r: 4, fill: "#f59e0b" }}
              />
              <Line
                yAxisId="power"
                type="monotone"
                dataKey="predictedPowerW"
                name="Forecast"
                stroke="#94a3b8"
                strokeWidth={1.75}
                strokeDasharray="5 4"
                dot={false}
                activeDot={{ r: 3, fill: "#94a3b8" }}
              />
              <Line
                yAxisId="voltage"
                type="monotone"
                dataKey="gridVoltageV"
                name="Grid Voltage"
                stroke="#10b981"
                strokeWidth={1.6}
                connectNulls={false}
                dot={false}
                activeDot={{ r: 3.5, fill: "#10b981" }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
