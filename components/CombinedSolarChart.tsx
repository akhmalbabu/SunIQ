"use client";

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
}

export function CombinedSolarChart({
  data,
  voltageThresholdV = 264,
}: CombinedSolarChartProps) {
  return (
    <div className="rounded-2xl liquid-card p-3.5 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50">
          Solar, Forecast &amp; Grid Voltage
        </h2>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600 dark:text-zinc-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            Solar
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-amber-500" />
            Forecast
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-sky-500" />
            L1 V
          </span>
          <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-red-600" />
            {voltageThresholdV}V
          </span>
        </div>
      </div>

      <div className="w-full min-w-0 overflow-hidden h-[230px] sm:h-[300px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{ top: 8, right: 6, left: -12, bottom: 0 }}
          >
            <defs>
              <linearGradient id="solarAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="rgba(148,163,184,0.22)"
              vertical={false}
            />
            <XAxis
              dataKey="timeLabel"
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
              yAxisId="volt"
              orientation="right"
              tick={{ fontSize: 10, fill: "#64748B" }}
              tickLine={false}
              axisLine={false}
              domain={[215, 275]}
              tickFormatter={(v) => `${v}V`}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "rgba(18, 18, 21, 0.94)",
                border: "1px solid rgba(63, 63, 70, 0.8)",
                borderRadius: "10px",
                fontSize: "11px",
                color: "#F4F4F5",
              }}
              labelStyle={{ color: "#A1A1AA", marginBottom: "4px", fontWeight: 600 }}
              formatter={(value, name) => {
                if (value === null || value === undefined) return ["—", String(name)];
                if (name === "L1 Grid Voltage") return [`${Number(value).toFixed(1)} V`, String(name)];
                return [`${Math.round(Number(value)).toLocaleString("en-IN")} W`, String(name)];
              }}
            />
            <ReferenceLine
              yAxisId="volt"
              y={voltageThresholdV}
              stroke="#DC2626"
              strokeDasharray="5 4"
              strokeWidth={1.5}
              label={{
                value: `${voltageThresholdV}V`,
                position: "insideTopRight",
                fill: "#DC2626",
                fontSize: 10,
                fontWeight: 600,
              }}
            />
            <Area
              yAxisId="power"
              type="monotone"
              dataKey="actualPowerW"
              name="Actual Solar"
              stroke="#059669"
              strokeWidth={2.2}
              fill="url(#solarAreaGrad)"
              connectNulls={false}
              dot={false}
              activeDot={{ r: 4 }}
            />
            <Line
              yAxisId="power"
              type="monotone"
              dataKey="predictedPowerW"
              name="Weather Predicted"
              stroke="#F59E0B"
              strokeWidth={1.8}
              strokeDasharray="5 4"
              dot={false}
              activeDot={{ r: 4 }}
            />
            <Line
              yAxisId="volt"
              type="monotone"
              dataKey="gridVoltageV"
              name="L1 Grid Voltage"
              stroke="#0EA5E9"
              strokeWidth={1.6}
              dot={false}
              activeDot={{ r: 4 }}
              connectNulls={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
