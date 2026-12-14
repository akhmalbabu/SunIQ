export interface PlainLanguageTranslation {
  title: string;
  explanation: string;
  tip: string;
  severity: "info" | "warning" | "critical";
  category: "grid" | "inverter" | "weather" | "sync" | "maintenance";
  rawCode?: string;
  rawDetails?: string;
}

export interface VoltageClassification {
  level: "normal" | "warning" | "overvoltage";
  label: string;
  shortLabel: string;
  textColorClass: string;
  badgeClass: string;
  dotClass: string;
}

export function classifyVoltage(
  voltageV: number,
  warningV = 258.0,
  thresholdV = 264.0
): VoltageClassification {
  if (voltageV >= thresholdV) {
    return {
      level: "overvoltage",
      label: `Over-Voltage (>= ${thresholdV.toFixed(0)}V)`,
      shortLabel: "Over-Volt Alert",
      textColorClass: "text-red-600 dark:text-red-400",
      badgeClass:
        "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900",
      dotClass: "bg-red-600",
    };
  }
  if (voltageV >= warningV) {
    return {
      level: "warning",
      label: `Elevated Grid (${warningV.toFixed(0)}V–${(thresholdV - 0.1).toFixed(1)}V)`,
      shortLabel: "Warning",
      textColorClass: "text-amber-600 dark:text-amber-400",
      badgeClass:
        "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900",
      dotClass: "bg-amber-500",
    };
  }
  return {
    level: "normal",
    label: `Normal (< ${warningV.toFixed(0)}V)`,
    shortLabel: "Normal",
    textColorClass: "text-emerald-600 dark:text-emerald-400",
    badgeClass:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900",
    dotClass: "bg-emerald-600",
  };
}

export function translateVoltageSpike(
  peakVoltageV: number,
  thresholdV = 264.0,
  warningV = 258.0,
  isDaytimeTrip = false,
  rawCode?: string,
  rawDetails?: string
): PlainLanguageTranslation {
  if (peakVoltageV >= thresholdV || isDaytimeTrip) {
    return {
      title: isDaytimeTrip
        ? "Daytime Solar Protection Pause (High Street Voltage)"
        : "High Grid Voltage Alert (Above Safe Limit)",
      explanation: isDaytimeTrip
        ? `Your inverter temporarily paused solar export because the KSEB single-phase line reached ${peakVoltageV.toFixed(1)}V, above the ${thresholdV.toFixed(0)}V safety cutoff.`
        : `The incoming KSEB street line spiked to ${peakVoltageV.toFixed(1)}V, crossing the ${thresholdV.toFixed(0)}V single-phase safety threshold.`,
      tip: "Turn on a heavy appliance (water pump, washing machine, or AC) during peak noon sunshine to absorb power locally and ease line voltage, or ask KSEB to inspect transformer tap settings.",
      severity: "critical",
      category: "grid",
      rawCode: rawCode || `L1_OV_${peakVoltageV.toFixed(1)}V`,
      rawDetails:
        rawDetails ||
        `Single-phase L1 grid voltage measured ${peakVoltageV.toFixed(1)}V (threshold: ${thresholdV.toFixed(1)}V).`,
    };
  }

  return {
    title: "Elevated Grid Voltage Notice",
    explanation: `Line voltage rose to ${peakVoltageV.toFixed(1)}V, entering the ${warningV.toFixed(0)}V–${(thresholdV - 0.1).toFixed(1)}V caution zone near the inverter cutoff.`,
    tip: "Consider scheduling afternoon laundry or water pumping now to keep voltage comfortably below 258V.",
    severity: "warning",
    category: "grid",
    rawCode: rawCode || `L1_WARN_${peakVoltageV.toFixed(1)}V`,
    rawDetails:
      rawDetails ||
      `Single-phase L1 grid voltage measured ${peakVoltageV.toFixed(1)}V (warning band: ${warningV.toFixed(1)}V–${thresholdV.toFixed(1)}V).`,
  };
}

const DEYE_CODE_MAP: Array<{
  match: RegExp;
  translation: Omit<PlainLanguageTranslation, "rawCode" | "rawDetails">;
}> = [
  {
    match: /\b(F18|AC_OC|AC\s*Over\s*Current|Hardware\s*Over\s*Current)\b/i,
    translation: {
      title: "Sudden Grid Surge Protection Triggered",
      explanation:
        "The inverter detected a sharp electrical surge on the AC side and briefly paused export to protect internal electronics.",
      tip: "Wait 3–5 minutes for automatic reconnection. If this repeats during midday, check for loose AC breaker terminals or unstable neighborhood voltage.",
      severity: "critical",
      category: "grid",
    },
  },
  {
    match: /\b(F35|No\s*AC\s*Grid|Grid\s*Loss|Utility\s*Loss|AC_UV|Grid\s*Disconnect)\b/i,
    translation: {
      title: "KSEB Power Line Outage Detected",
      explanation:
        "Your grid-tied solar inverter automatically paused generation because the KSEB street power supply went down or dropped too low.",
      tip: "This is normal safety anti-islanding behavior. Solar generation will resume automatically a few minutes after KSEB power returns.",
      severity: "warning",
      category: "grid",
    },
  },
  {
    match: /(\bF33\b|\bF34\b|\bF29\b|\bF41\b|\bF56\b|\bG01\b|O\s*verVolt|AC\s*Over\s*Volt|Grid\s*Over\s*Volt|OV_G|Vac_High)/i,
    translation: {
      title: "High KSEB Line Voltage Pause",
      explanation:
        "Street electricity voltage rose above the 264V safety limit, so the inverter paused solar export to keep home appliances safe.",
      tip: "Run high-load appliances (washing machine or water motor) between 11:00 AM and 02:30 PM, and contact KSEB if trips happen daily.",
      severity: "critical",
      category: "grid",
    },
  },
  {
    match: /(\bF42\b|Freq|Frequency)/i,
    translation: {
      title: "Grid Frequency Instability Pause",
      explanation:
        "The incoming grid frequency drifted outside India's normal 50 Hz operating band, causing a brief protective pause.",
      tip: "No action needed unless frequent; the inverter automatically reconnects once grid frequency stabilizes.",
      severity: "warning",
      category: "grid",
    },
  },
  {
    match: /\b(F24|F25|Insulation|ISO)\b/i,
    translation: {
      title: "Roof Wiring Moisture / Insulation Check Needed",
      explanation:
        "The inverter detected reduced electrical insulation resistance on the rooftop solar DC cables, often caused by morning dew or rain seepage.",
      tip: "Inspect roof MC4 connectors and DC conduit seals for water ingress, especially after heavy Kerala rain, and call your installer if it persists.",
      severity: "critical",
      category: "inverter",
    },
  },
  {
    match: /\b(F20|F26|DC\s*Over|PV\s*Over)\b/i,
    translation: {
      title: "Solar Panel DC Input Spike Protection",
      explanation:
        "Solar panel string input momentarily exceeded normal DC operating limits and the inverter protected itself.",
      tip: "Check if it clears on its own after clouds pass. Contact your solar technician if it appears repeatedly on clear mornings.",
      severity: "warning",
      category: "inverter",
    },
  },
  {
    match: /\b(F64|Temp|Over\s*Temp|Heatsink)\b/i,
    translation: {
      title: "Inverter Running Warm — Cooling Recommended",
      explanation:
        "Internal inverter temperature climbed high during heavy afternoon generation, which can gently reduce solar output.",
      tip: "Ensure at least 30 cm of clear airflow around the inverter fins and clear away any dust or cobwebs.",
      severity: "warning",
      category: "maintenance",
    },
  },
  {
    match: /\b(2101021|2101020|2101022|2101019|invalid\s*password|account\s*not\s*exist)\b/i,
    translation: {
      title: "Deye Cloud Sign-In Details Did Not Match",
      explanation:
        "Deye Cloud India did not recognize your email/mobile number or password combination.",
      tip: "Double-check your Deye Cloud app login email or 10-digit Indian mobile number (+91) and password, then try signing in again.",
      severity: "warning",
      category: "sync",
    },
  },
  {
    match: /\b(1000001|1000016|1000033|appId|appSecret|signature|unauthorized|401|403|token)\b/i,
    translation: {
      title: "Deye Cloud Session Needs Refresh",
      explanation:
        "Your Deye Cloud connection session expired or the developer app credentials need verification.",
      tip: "Open Settings and click 'Login & Sync Real Data' to refresh your secure connection.",
      severity: "warning",
      category: "sync",
    },
  },
  {
    match: /\b(429|rate\s*limit|too\s*many|frequent)\b/i,
    translation: {
      title: "Deye Cloud Sync Temporarily Paused (Rate Limit)",
      explanation:
        "Deye Cloud received too many quick refresh requests in a short period and asked us to wait briefly.",
      tip: "Your stored readings remain intact. Wait 1–2 minutes before triggering another manual sync.",
      severity: "info",
      category: "sync",
    },
  },
  {
    match: /\b(ENOTFOUND|ETIMEDOUT|ECONNREFUSED|fetch\s*failed|network|timeout|abort)\b/i,
    translation: {
      title: "Unable to Reach Cloud Server Right Now",
      explanation:
        "The app could not connect to the remote service over the internet at this moment.",
      tip: "Check your internet connection and retry in a few moments. All locally saved solar history remains safe.",
      severity: "warning",
      category: "sync",
    },
  },
];

export function translateDeyeError(
  rawCode?: string | number | null,
  rawMessage?: string | null,
  fallbackCategory: PlainLanguageTranslation["category"] = "inverter"
): PlainLanguageTranslation {
  const codeStr = rawCode !== undefined && rawCode !== null ? String(rawCode).trim() : "";
  const msgStr = rawMessage ? String(rawMessage).trim() : "";
  const combined = `${codeStr} ${msgStr}`.trim();

  for (const entry of DEYE_CODE_MAP) {
    if (entry.match.test(combined)) {
      return {
        ...entry.translation,
        rawCode: codeStr || undefined,
        rawDetails: msgStr || codeStr || undefined,
      };
    }
  }

  return {
    title:
      fallbackCategory === "sync"
        ? "Could Not Complete Cloud Sync"
        : "Inverter Reported a Protective Notice",
    explanation:
      fallbackCategory === "sync"
        ? "The monitoring server returned an unexpected response while updating your plant data."
        : "Your solar inverter logged a brief status notice while monitoring power quality.",
    tip:
      fallbackCategory === "sync"
        ? "Verify your Deye Cloud credentials in Settings and try syncing again shortly."
        : "If generation continues normally, no immediate action is needed; expand Technical Info if sharing with your installer.",
    severity: "warning",
    category: fallbackCategory,
    rawCode: codeStr || undefined,
    rawDetails: msgStr || codeStr || "No extra technical payload provided.",
  };
}
