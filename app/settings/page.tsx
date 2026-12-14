import { Suspense } from "react";
import SettingsClient from "@/components/SettingsClient";
import { PageLoader } from "@/components/PageLoader";

export const instant = false;

export default function SettingsRoutePage() {
  return (
    <Suspense fallback={<PageLoader cards={3} />}>
      <SettingsClient />
    </Suspense>
  );
}
