import { Suspense } from "react";
import GridVoltageClient from "@/components/GridVoltageClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function GridVoltagePage() {
  return (
    <Suspense fallback={<PageLoader cards={4} />}>
      <GridVoltageClient />
    </Suspense>
  );
}
