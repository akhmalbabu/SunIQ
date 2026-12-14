const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const INITIAL_DELAY_MS = 15 * 1000;

const globalScheduler = globalThis as unknown as {
  __sunIqHourlySchedulerRegistered?: boolean;
  __sunIqHourlySchedulerInterval?: ReturnType<typeof setInterval>;
};

async function tickAutonomousHourlyAi() {
  try {
    const { runAutonomousHourlyAnalysisAllUsers } = await import(
      "./autonomous-hourly-ai"
    );
    await runAutonomousHourlyAnalysisAllUsers({ forceManual: false });
  } catch (err) {
    console.error("[SunIQ Hourly AI] Background tick failed:", err);
  }
}

export function startHourlyAiScheduler() {
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  if (globalScheduler.__sunIqHourlySchedulerRegistered) {
    return;
  }
  globalScheduler.__sunIqHourlySchedulerRegistered = true;

  const initialTimer = setTimeout(() => {
    void tickAutonomousHourlyAi();
  }, INITIAL_DELAY_MS);
  initialTimer.unref?.();

  const intervalTimer = setInterval(() => {
    void tickAutonomousHourlyAi();
  }, FIFTEEN_MINUTES_MS);
  intervalTimer.unref?.();
  globalScheduler.__sunIqHourlySchedulerInterval = intervalTimer;
}
