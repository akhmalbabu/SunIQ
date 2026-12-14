import { Suspense } from "react";
import OverviewClient from "@/components/OverviewClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function HomePage() {
  return (
    <Suspense fallback={<PageLoader cards={6} />}>
      <OverviewClient />
    </Suspense>
  );
}
