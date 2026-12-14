import { Flame, Leaf, Trees } from "lucide-react";

interface EnvironmentalBenefitsSectionProps {
  lifetimeTotalKwh: number;
}

function formatMass(kg: number): string {
  if (kg >= 1000) {
    return `${(kg / 1000).toFixed(2)} Tons`;
  }
  return `${Math.round(kg).toLocaleString("en-IN")} kg`;
}

export function EnvironmentalBenefitsSection({
  lifetimeTotalKwh,
}: EnvironmentalBenefitsSectionProps) {
  const safeKwh = Math.max(0, lifetimeTotalKwh);
  const co2AvoidedKg = safeKwh * 0.82;
  const treesPlanted = Math.round(co2AvoidedKg / 21.77);
  const coalSavedKg = safeKwh * 0.4;

  const cards = [
    {
      label: "CO₂ Avoided",
      value: formatMass(co2AvoidedKg),
      status: "Offset",
      icon: <Leaf className="h-3.5 w-3.5 text-emerald-600 shrink-0" />,
    },
    {
      label: "Trees Planted",
      value: `${treesPlanted.toLocaleString("en-IN")}`,
      status: "Trees eq.",
      icon: <Trees className="h-3.5 w-3.5 text-emerald-600 shrink-0" />,
    },
    {
      label: "Coal Saved",
      value: formatMass(coalSavedKg),
      status: "Fuel saved",
      icon: <Flame className="h-3.5 w-3.5 text-amber-500 shrink-0" />,
    },
  ];

  return (
    <section aria-label="Environmental Benefits" className="space-y-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
          Environmental Benefits
        </h2>
        <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
          {Math.round(safeKwh).toLocaleString("en-IN")} kWh total
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-3 items-stretch">
        {cards.map((card) => (
          <div
            key={card.label}
            className="h-full min-w-0 rounded-2xl liquid-card p-3 sm:p-4 flex flex-col justify-between gap-1.5"
          >
            <div className="flex items-center gap-1 text-[10px] sm:text-xs font-medium text-slate-500 dark:text-zinc-400 min-w-0">
              {card.icon}
              <span className="truncate">{card.label}</span>
            </div>

            <div className="text-sm min-[375px]:text-[15px] sm:text-xl lg:text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap truncate">
              {card.value}
            </div>

            <div className="text-[10px] sm:text-xs font-medium text-slate-500 dark:text-zinc-400 truncate">
              {card.status}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
