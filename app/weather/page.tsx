import { Suspense } from "react";
import WeatherClient from "@/components/WeatherClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function WeatherPage() {
  return (
    <Suspense fallback={<PageLoader cards={3} />}>
      <WeatherClient />
    </Suspense>
  );
}
