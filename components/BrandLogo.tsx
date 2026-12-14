import { useId } from "react";

interface BrandLogoProps {
  variant?: "full" | "icon";
  size?: "sm" | "md" | "lg";
  subtitle?: string;
}

const SIZE_MAP = {
  sm: { box: "h-8 w-8", title: "text-sm", sub: "text-[10px]" },
  md: { box: "h-9 w-9", title: "text-base", sub: "text-[11px]" },
  lg: { box: "h-12 w-12", title: "text-lg", sub: "text-xs" },
};

export function BrandLogo({
  variant = "full",
  size = "md",
  subtitle,
}: BrandLogoProps) {
  const cfg = SIZE_MAP[size];
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");

  const emblem = (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      aria-label="SunIQ"
      role="img"
      className={`${cfg.box} shrink-0 block select-none drop-shadow-[0_4px_12px_rgba(6,10,18,0.18)]`}
    >
      <defs>
        <clipPath id={`${uid}-clip`}>
          <rect x="24" y="24" width="464" height="464" rx="116" />
        </clipPath>
        <linearGradient
          id={`${uid}-bg`}
          x1="48"
          y1="24"
          x2="464"
          y2="488"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#13213D" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#091224" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#050911" stopOpacity="0.99" />
        </linearGradient>
        <linearGradient
          id={`${uid}-sheen`}
          x1="256"
          y1="24"
          x2="256"
          y2="230"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="42%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${uid}-rim`}
          x1="24"
          y1="24"
          x2="488"
          y2="488"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FBBF24" stopOpacity="0.92" />
          <stop offset="30%" stopColor="#FFFFFF" stopOpacity="0.75" />
          <stop offset="68%" stopColor="#10B981" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.95" />
        </linearGradient>
        <radialGradient
          id={`${uid}-solar`}
          cx="256"
          cy="236"
          r="136"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FEF9C3" stopOpacity="1" />
          <stop offset="26%" stopColor="#FBBF24" stopOpacity="0.96" />
          <stop offset="56%" stopColor="#F97316" stopOpacity="0.64" />
          <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={`${uid}-arc`}
          x1="125"
          y1="120"
          x2="365"
          y2="190"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FDE047" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#F97316" stopOpacity="0.75" />
          <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${uid}-q-metal`}
          x1="128"
          y1="112"
          x2="386"
          y2="390"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="30%" stopColor="#E2E8F0" />
          <stop offset="68%" stopColor="#94A3B8" />
          <stop offset="100%" stopColor="#64748B" />
        </linearGradient>
        <linearGradient
          id={`${uid}-q-bevel`}
          x1="144"
          y1="124"
          x2="368"
          y2="368"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#E2E8F0" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.5" />
        </linearGradient>
        <linearGradient
          id={`${uid}-q-tail`}
          x1="258"
          y1="268"
          x2="388"
          y2="396"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="45%" stopColor="#CBD5E1" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient
          id={`${uid}-wave`}
          x1="48"
          y1="252"
          x2="464"
          y2="252"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.15" />
          <stop offset="22%" stopColor="#10B981" stopOpacity="0.98" />
          <stop offset="52%" stopColor="#34D399" stopOpacity="1" />
          <stop offset="78%" stopColor="#06B6D4" stopOpacity="1" />
          <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.2" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#${uid}-clip)`}>
        <rect x="24" y="24" width="464" height="464" rx="116" fill={`url(#${uid}-bg)`} />
        <circle cx="140" cy="140" r="150" fill="#F97316" fillOpacity="0.16" />
        <circle cx="382" cy="364" r="160" fill="#06B6D4" fillOpacity="0.18" />
        <circle cx="256" cy="236" r="136" fill={`url(#${uid}-solar)`} />
        <path
          d="M 24 140 C 24 72 72 24 140 24 L 372 24 C 440 24 488 72 488 140 L 488 192 C 412 162 334 148 256 148 C 178 148 100 162 24 192 Z"
          fill={`url(#${uid}-sheen)`}
        />
        <path
          d="M 116 226 A 142 142 0 0 1 384 176"
          stroke={`url(#${uid}-arc)`}
          strokeWidth="8"
          strokeLinecap="round"
          opacity="0.9"
        />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 256 108 C 179.78 108 118 169.78 118 246 C 118 322.22 179.78 384 256 384 C 332.22 384 394 322.22 394 246 C 394 169.78 332.22 108 256 108 Z M 256 172 C 296.87 172 330 205.13 330 246 C 330 286.87 296.87 320 256 320 C 215.13 320 182 286.87 182 246 C 182 205.13 215.13 172 256 172 Z"
          fill={`url(#${uid}-q-metal)`}
        />
        <circle
          cx="256"
          cy="246"
          r="137"
          stroke={`url(#${uid}-q-bevel)`}
          strokeWidth="2"
        />
        <path
          d="M 48 256 C 118 256 146 284 188 258 C 224 236 242 204 268 210 C 296 216 312 274 356 264 C 396 255 424 244 464 248"
          stroke={`url(#${uid}-wave)`}
          strokeWidth="18"
          strokeLinecap="round"
          opacity="0.85"
        />
        <path
          d="M 58 256 C 122 256 148 281 188 258 C 224 236 242 206 268 212 C 296 218 312 271 356 262 C 394 254 422 246 454 248"
          stroke="#ECFEFF"
          strokeOpacity="0.95"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path
          d="M 262 274 C 276 260 298 260 312 274 L 392 354 C 400 362 400 374 392 382 L 376 398 C 368 406 356 406 348 398 L 262 312 C 254 304 254 282 262 274 Z"
          fill={`url(#${uid}-q-tail)`}
        />
        <path
          d="M 272 272 C 282 266 296 268 306 278 L 386 358"
          stroke="#FFFFFF"
          strokeOpacity="0.72"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>

      <rect
        x="25.5"
        y="25.5"
        width="461"
        height="461"
        rx="114.5"
        stroke={`url(#${uid}-rim)`}
        strokeWidth="3.5"
      />
      <path
        d="M 148 27.5 H 364"
        stroke="#FFFFFF"
        strokeOpacity="0.68"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );

  if (variant === "icon") {
    return emblem;
  }

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      {emblem}
      <div className="flex flex-col leading-tight min-w-0">
        <span className={`${cfg.title} font-bold tracking-tight truncate`}>
          <span className="text-slate-900 dark:text-white">Sun</span>
          <span className="bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 bg-clip-text text-transparent">
            IQ
          </span>
        </span>
        {subtitle && (
          <span
            className={`${cfg.sub} font-medium text-slate-500 dark:text-zinc-400 truncate`}
          >
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
