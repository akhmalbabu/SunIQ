import { Suspense } from "react";
import OverVoltageClient from "@/components/OverVoltageClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function OverVoltageRoutePage() {
  return (
    <Suspense fallback={<PageLoader cards={3} />}>
      <OverVoltageClient />
    </Suspense>
  );
}
