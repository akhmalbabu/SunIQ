export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startHourlyAiScheduler } = await import("./lib/hourly-scheduler");
    startHourlyAiScheduler();
  }
}
