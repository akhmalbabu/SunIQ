import { Suspense } from "react";
import ReportsClient from "@/components/ReportsClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function ReportsPage() {
  return (
    <Suspense fallback={<PageLoader cards={4} />}>
      <ReportsClient />
    </Suspense>
  );
}
