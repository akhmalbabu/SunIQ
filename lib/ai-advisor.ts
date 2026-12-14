import { WeatherForecastPayload } from "./weather-service";
import { formatHourMinute12h } from "./time";

export interface SmartAdvisorCard {
  id: string;
  category: "appliance" | "voltage" | "weather" | "cleaning";
  severity: "positive" | "warning" | "alert";
  title: string;
  message: string;
  windowLabel?: string;
}

export interface SmartAdvisorInput {
  livePowerW: number;
  liveGridVoltageV: number;
  voltageWarningV: number;
  voltageThresholdV: number;
  weather: WeatherForecastPayload;
  recentPeakVoltageV: number;
  recentTripCount7d: number;
  daysSinceLastRainOrClean: number;
  efficiencyCalFactor: number;
}

export function buildSmartAdvisorCards(input: SmartAdvisorInput): SmartAdvisorCard[] {
  const cards: SmartAdvisorCard[] = [];

  // 1. Peak-Solar & High-Voltage Appliance Scheduling (> 3.2 kW or 258V–264V window)
  const highSolarHours = input.weather.todayHourly.filter((h) => h.predictedPowerW >= 3200);
  const peakWindowText =
    highSolarHours.length > 0
      ? `${formatHourMinute12h(highSolarHours[0].hour, 0)} – ${formatHourMinute12h(
          Math.min(18, highSolarHours[highSolarHours.length - 1].hour + 1),
          0
        )}`
      : input.weather.todayPeakWindow12h;

  if (
    input.liveGridVoltageV >= input.voltageWarningV ||
    input.recentPeakVoltageV >= input.voltageThresholdV ||
    input.recentTripCount7d > 0
  ) {
    cards.push({
      id: "appliance-voltage-buffer",
      category: "voltage",
      severity: input.liveGridVoltageV >= input.voltageThresholdV ? "alert" : "warning",
      title: "Run Heavy Loads During High-Voltage Midday Window",
      message: `Street voltage peaked at ${Math.max(input.liveGridVoltageV, input.recentPeakVoltageV).toFixed(1)}V. Schedule washing machine or water pump between ${peakWindowText} to absorb solar locally and prevent 264V trips.`,
      windowLabel: peakWindowText,
    });
  } else if (highSolarHours.length > 0) {
    cards.push({
      id: "appliance-peak-solar",
      category: "appliance",
      severity: "positive",
      title: "Ideal Free-Solar Window for Heavy Appliances",
      message: `Solar output exceeds 3.2 kW from ${peakWindowText}. Run your water pump, iron, or washing machine then for maximum self-consumption.`,
      windowLabel: peakWindowText,
    });
  } else {
    cards.push({
      id: "appliance-moderate-solar",
      category: "appliance",
      severity: "positive",
      title: "Stagger High-Load Appliances Today",
      message: `Peak solar generation centers around ${input.weather.todayPeakWindow12h}. Avoid running multiple heavy loads simultaneously outside midday.`,
      windowLabel: input.weather.todayPeakWindow12h,
    });
  }

  // 2. Cloudy Weather Alert (Today or Next 2 Days)
  const cloudyUpcoming = input.weather.forecast7Days
    .slice(0, 3)
    .filter((d) => d.avgCloudCoverPct >= 45 || d.predictedKwh < 14);

  if (cloudyUpcoming.length > 0) {
    const firstCloudy = cloudyUpcoming[0];
    cards.push({
      id: "weather-cloudy-alert",
      category: "weather",
      severity: "warning",
      title: `Cloudy Generation Dip Expected (${firstCloudy.dayLabel})`,
      message: `${firstCloudy.avgCloudCoverPct}% daytime cloud cover on ${firstCloudy.shortDate} lowers expected yield to ~${firstCloudy.predictedKwh.toFixed(1)} kWh. Shift laundry to clearer days.`,
      windowLabel: firstCloudy.shortDate,
    });
  } else {
    const bestDay = [...input.weather.forecast7Days].sort(
      (a, b) => b.predictedKwh - a.predictedKwh
    )[0];
    cards.push({
      id: "weather-clear-outlook",
      category: "weather",
      severity: "positive",
      title: "Strong 7-Day Kerala Sunshine Ahead",
      message: `Clear skies dominate this week with ${bestDay?.dayLabel ?? "upcoming"} (${bestDay?.shortDate ?? ""}) forecast to hit ~${bestDay?.predictedKwh.toFixed(1) ?? "23.0"} kWh.`,
      windowLabel: bestDay?.shortDate,
    });
  }

  // 3. 14–21 Day Clear-Sky Panel Cleaning Reminder
  const daysDry = input.daysSinceLastRainOrClean;
  if (daysDry >= 14 || input.efficiencyCalFactor <= 0.89) {
    cards.push({
      id: "cleaning-reminder",
      category: "cleaning",
      severity: daysDry >= 21 ? "warning" : "positive",
      title: `Panel Rinse Suggested (${daysDry} Dry Days)`,
      message: `No significant rain or wash logged for ${daysDry} days (efficiency factor ${input.efficiencyCalFactor.toFixed(2)}). Rinse panels early morning before 08:00 AM for +4–7% recovery.`,
      windowLabel: "06:30 AM – 08:00 AM",
    });
  } else {
    const daysUntilNext = Math.max(1, 16 - daysDry);
    cards.push({
      id: "cleaning-status-good",
      category: "cleaning",
      severity: "positive",
      title: "Panel Surface Cleanliness Looking Healthy",
      message: `Recent rain/wash keeps dust losses low (${daysDry} dry days). Next early-morning water rinse is due in ~${daysUntilNext} days.`,
      windowLabel: `In ~${daysUntilNext} days`,
    });
  }

  return cards;
}
