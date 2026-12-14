import { Suspense } from "react";
import BillingClient from "@/components/BillingClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function BillingRoutePage() {
  return (
    <Suspense fallback={<PageLoader cards={4} />}>
      <BillingClient />
    </Suspense>
  );
}
