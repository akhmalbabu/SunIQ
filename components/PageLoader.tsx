import { BrandLogo } from "./BrandLogo";

export function PageLoader({ cards = 6 }: { cards?: number }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <BrandLogo variant="full" size="sm" subtitle="Loading" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch">
        {Array.from({ length: cards }).map((_, idx) => (
          <div
            key={idx}
            className="h-24 sm:h-28 rounded-2xl liquid-card animate-pulse"
          />
        ))}
      </div>
      <div className="h-56 sm:h-64 rounded-2xl liquid-card animate-pulse" />
    </div>
  );
}
