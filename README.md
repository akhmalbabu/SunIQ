<div align="center">

# ☀️ SunIQ
### Solar Monitoring, Forecasting & KSEB Analytics

[![Live Website](https://img.shields.io/badge/Live_Website-suniq.vercel.app-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://suniq.vercel.app/)
[![Next.js](https://img.shields.io/badge/Next.js-16.5.1-black?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-3D_Dashboard-000000?style=for-the-badge&logo=three.js&logoColor=white)](https://threejs.org/)
[![Prisma](https://img.shields.io/badge/Prisma-PostgreSQL-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![PWA](https://img.shields.io/badge/PWA-Installable-16A34A?style=for-the-badge&logo=pwa&logoColor=white)](https://web.dev/explore/progressive-web-apps)

**A solar monitoring dashboard that combines Deye inverter telemetry, Open-Meteo forecasts, solar geometry, billing estimates, and Gemini-powered diagnostics.**

[🌐 Live website](https://suniq.vercel.app/) • [📦 Source repository](https://github.com/akhmalbabu/SunIQ) • [🏗️ Architecture](#architecture) • [🚀 Local setup](#local-development)

</div>

> The live URL and repository link above come from the project notes. The ZIP contains a Vercel cron configuration, but it does not include the Vercel project settings or a GitHub deployment workflow, so deployment status and automatic deployment cannot be verified from the archive.

> **Security notice:** The ZIP includes a `.env` file even though `.gitignore` excludes it. Its contents were not inspected or reproduced here. Treat any credentials in that file as exposed: rotate them, create a fresh environment file, and never publish `.env`, database credentials, or generated secrets. The ZIP also includes `.next/` build artifacts; regenerate these locally rather than committing them.

## Overview

SunIQ is a Next.js App Router application for monitoring a configured solar plant. It combines inverter telemetry, weather forecasts, solar-position calculations, billing data, and a three-dimensional solar dashboard. The project notes describe the target deployment as Vercel with Neon PostgreSQL; the Prisma schema confirms PostgreSQL, while the specific database host and deployment settings are external to the ZIP.

The supplied source targets a configurable plant. The Prisma schema defaults plant capacity to 5.0 kW, but capacity, location, panel layout, tariffs, voltage thresholds, and integration settings are stored per plant.

## Key features

- **Deye Cloud integration:** Connect to a Deye account, sync inverter readings, and request live telemetry.
- **Weather and solar forecast:** Use Open-Meteo forecast and archive endpoints with hourly weather data and sunrise/sunset values.
- **Solar geometry:** Calculate sunrise, sunset, sun path, azimuth, and elevation from plant location and date, with weather-provided times where available.
- **Three.js solar view:** Render the plant layout and power-flow visualization with a 2D/error-boundary fallback.
- **Dashboard and analysis:** Combine telemetry, forecast, energy, voltage, alerts, and plant configuration in a per-user dashboard.
- **Appliance guidance:** Show solar-use recommendations based on the plant’s estimated generation and operating conditions.
- **KSEB-oriented billing:** Track import/export calibration, configured tariffs, estimated savings, and billing-cycle data.
- **Voltage and inverter diagnostics:** Store voltage events and alerts. The schema defaults are 230 V nominal, 258 V warning, and 264 V threshold; users can configure plant values.
- **Gemini AI:** Provide chat and scheduled/daylight diagnostics through Google’s `@google/genai` SDK. A Gemini key is configured per plant in Settings; the app does not use the OpenAI SDK.
- **PWA:** Include a web manifest, icons, and service-worker asset caching. The service worker does not make the authenticated API or data-entry flows work offline.
- **User accounts:** Use bcrypt password hashes and signed session cookies for app authentication.

Forecasts, outage loss, savings, and appliance windows are estimates driven by the configured plant data and external services. Verify engineering assumptions, tariffs, and alerts against the inverter, KSEB bills, and the specific equipment before acting on them.

## Architecture

The diagram below reflects the source tree. The Vercel host and live URL are taken from the supplied project notes; the source ZIP itself does not contain Vercel project configuration beyond `vercel.json`.

```mermaid
flowchart LR
  User["Solar plant owner<br/>mobile or desktop browser"]
  Live["Live website from project notes<br/>https://suniq.vercel.app/"]
  PWA["Next.js App Router UI<br/>installable PWA shell"]
  API["Next.js route handlers<br/>/api/*"]
  Deye["Deye Cloud API"]
  Weather["Open-Meteo forecast and archive APIs"]
  Gemini["Google Gemini API<br/>per-plant key"]
  Prisma["Prisma Client"]
  DB[("PostgreSQL<br/>Neon named in project notes")]
  Cron["Vercel cron<br/>30 0 * * * (daily)"]
  GitHub["GitHub source<br/>deployment integration not in ZIP"]

  User <-->|HTTPS| Live
  Live --> PWA
  PWA -->|authenticated same-origin requests| API
  API --> Prisma
  Prisma <--> DB
  API -->|sync / live telemetry| Deye
  API -->|forecast / archive weather| Weather
  API -->|chat and diagnostics| Gemini
  Cron -->|GET /api/cron/hourly-ai| API
  GitHub -.->|automatic deploy described in notes| Live

  click Live "https://suniq.vercel.app/" "Open the live website"
```

### Telemetry and analysis sequence

```mermaid
sequenceDiagram
  actor Owner as Plant owner
  participant Browser as Next.js UI / PWA
  participant App as Next.js route handlers
  participant Auth as Session authentication
  participant Deye as Deye Cloud
  participant Weather as Open-Meteo
  participant Prisma as Prisma Client
  participant DB as PostgreSQL
  participant Gemini as Gemini API

  Owner->>Browser: Open dashboard and sign in
  Browser->>App: POST /api/auth/login
  App->>Prisma: Find account and verify bcrypt hash
  Prisma->>DB: Read user record
  DB-->>Prisma: User record
  Prisma-->>App: Authentication result
  App-->>Browser: Set signed HttpOnly session cookie
  Browser->>App: GET /api/dashboard with session cookie
  App->>Auth: Validate session and load plant configuration
  Auth->>Prisma: Read plant settings and telemetry
  Prisma->>DB: Query readings, logs, summaries, and weather cache
  DB-->>Prisma: Stored plant data
  opt Deye data is requested or stale
    App->>Deye: Fetch or sync inverter telemetry
    Deye-->>App: Power, energy, voltage, and plant readings
    App->>Prisma: Persist telemetry and event summaries
    Prisma->>DB: Write plant-scoped records
  end
  opt Weather cache is stale or refresh requested
    App->>Weather: Request forecast or historical weather
    Weather-->>App: Hourly weather and solar inputs
    App->>Prisma: Refresh weather cache and derived data
    Prisma->>DB: Store user-scoped cache and summaries
  end
  App-->>Browser: Return dashboard snapshot
  opt User requests AI chat or scheduled daylight diagnostic
    Browser->>App: POST /api/ai/chat or cron GET /api/cron/hourly-ai
    App->>Gemini: Send plant context for analysis
    Gemini-->>App: Diagnostic response
    App->>Prisma: Save report data
    Prisma->>DB: Persist report
    App-->>Browser: Return report or assistant response
  end
```

### Forecast and calculation notes

- The solar-geometry module prefers sunrise/sunset values from weather data and has an astronomical fallback. It derives the forecast window from those times rather than using a fixed all-day chart range.
- The source includes weather-driven forecast and telemetry-merge modules, plus configured plant capacity, tilt, azimuth, efficiency calibration, import/export tariffs, and voltage thresholds.
- Gemini diagnostics are gated by the active daylight window in the autonomous analysis code. The dashboard can refresh stale data; `vercel.json` itself schedules the cron route once per day, not once per hour.
- The project notes cite a temperature derating assumption of roughly 0.4% per °C above 25°C. Confirm the actual coefficient against the installed module datasheet before using generated output as an engineering estimate.

## Technology stack

Versions below show the package declarations and the versions resolved in `package-lock.json`.

| Area | Project details |
| --- | --- |
| Framework | Next.js `16.5.1` App Router |
| UI runtime | React and React DOM `19.3.1` |
| Language | TypeScript with `strict: true`; TSX components |
| Styling | Tailwind CSS and `@tailwindcss/turbopack` `4.3.3` |
| 3D and charts | Three.js `0.187.0`, Recharts `3.11.3` |
| Database layer | Prisma / `@prisma/client` `6.19.3`; PostgreSQL provider |
| AI client | Google `@google/genai` `3.9.0` |
| Authentication helpers | `bcryptjs` `3.0.3` and `jose` `6.3.1` |
| Icons | `lucide-react` `1.91.0` |
| Node requirement | Next.js requires Node `>=20.9`; `@google/genai` requires Node `>=22`. Use Node 22 or newer. |
| Package manager | npm; lockfile version 3 |
| Testing | No `test` script or test directory is included in this ZIP. `npm run lint` is available. |

## Project structure

```text
.
├── app/
│   ├── api/
│   │   ├── ai/chat/route.ts
│   │   ├── alerts/route.ts
│   │   ├── analysis/route.ts
│   │   ├── auth/
│   │   │   ├── login/route.ts
│   │   │   ├── logout/route.ts
│   │   │   ├── me/route.ts
│   │   │   └── register/route.ts
│   │   ├── billing/route.ts
│   │   ├── cron/hourly-ai/route.ts
│   │   ├── dashboard/route.ts
│   │   ├── deye/
│   │   │   ├── login/route.ts
│   │   │   └── sync/route.ts
│   │   ├── health/route.ts
│   │   ├── hourly-reports/route.ts
│   │   ├── settings/route.ts
│   │   ├── telemetry/live/route.ts
│   │   └── weather/route.ts
│   ├── billing/page.tsx
│   ├── over-voltage/page.tsx
│   ├── settings/page.tsx
│   ├── weather/page.tsx
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   ├── AnalysisSection.tsx
│   ├── AppShell.tsx
│   ├── AuthProvider.tsx
│   ├── AuthScreen.tsx
│   ├── AutonomousHourlyReportSection.tsx
│   ├── BillingClient.tsx
│   ├── BrandLogo.tsx
│   ├── CombinedSolarChart.tsx
│   ├── EnvironmentalBenefitsSection.tsx
│   ├── LiveTelemetryProvider.tsx
│   ├── MetricCard.tsx
│   ├── OverVoltageClient.tsx
│   ├── OverviewClient.tsx
│   ├── PageLoader.tsx
│   ├── PlainAlertCard.tsx
│   ├── PlantOnboardingScreen.tsx
│   ├── PowerFlowCard.tsx
│   ├── PwaManager.tsx
│   ├── SettingsClient.tsx
│   ├── Solar3DErrorBoundary.tsx
│   ├── Solar3DScene.tsx
│   ├── Solar3DSettingsSection.tsx
│   ├── ThemeProvider.tsx
│   └── WeatherClient.tsx
├── lib/
│   ├── ai-advisor.ts
│   ├── analysis-service.ts
│   ├── auth.ts
│   ├── autonomous-hourly-ai.ts
│   ├── billing-service.ts
│   ├── client-cache.ts
│   ├── dashboard-service.ts
│   ├── deye-service.ts
│   ├── error-translator.ts
│   ├── hourly-scheduler.ts
│   ├── live-chart-merge.ts
│   ├── power-balance.ts
│   ├── prisma.ts
│   ├── solar-3d-config.ts
│   ├── sun-astronomy.ts
│   ├── telemetry-merge.ts
│   ├── time.ts
│   ├── use-mounted.ts
│   └── weather-service.ts
├── prisma/schema.prisma
├── public/
│   ├── apple-touch-icon.png
│   ├── favicon.ico
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── icon-maskable-512.png
│   ├── logo.svg
│   ├── manifest.json
│   └── sw.js
├── .env.example
├── .gitignore
├── AGENTS.md
├── eslint.config.mjs
├── instrumentation.ts
├── next-env.d.ts
├── next.config.ts
├── package.json
├── package-lock.json
├── README.md
├── tsconfig.json
├── tsconfig.tsbuildinfo      # generated TypeScript build metadata
└── vercel.json
```

The ZIP also contains `.env` and a `.next/` build directory. `.env` is sensitive configuration and `.next/` is generated build output; exclude both from a public source archive.

## Local development

### Requirements

- Node.js 22 or newer and npm.
- A PostgreSQL database. The project notes use Neon; any compatible PostgreSQL database can supply `DATABASE_URL`.
- Deye Cloud account/app settings for inverter synchronization.
- A Gemini API key for Gemini chat and AI reports. Weather forecasts use Open-Meteo.

### 1. Install dependencies

```bash
npm ci
```

The `postinstall` script runs `prisma generate`.

### 2. Create a clean environment file

The ZIP contains `.env` even though the project ignores it. Replace it with a fresh file based on the template; this command overwrites an existing `.env`:

```bash
cp .env.example .env
```

Set `DATABASE_URL` to your PostgreSQL connection string, for example:

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/suniq?sslmode=require"
```

Generate and set a unique `AUTH_SECRET` and `CRON_SECRET`; never deploy with the source-code fallback auth secret or an empty cron secret. Store Deye credentials and the Gemini key through the application’s Settings flow where applicable. Do not commit `.env` or paste key values into logs, issues, or chat.

### 3. Generate Prisma Client and prepare the database

```bash
npx prisma generate
npx prisma db push
```

The repository contains `prisma/schema.prisma` but no Prisma migration history. `db push` synchronizes the connected PostgreSQL schema directly; use a development database first and review schema changes before applying them to production.

### 4. Start the development server

```bash
npm run dev
```

The script runs `next dev -H 0.0.0.0`. Open [http://localhost:3000](http://localhost:3000/). The development server can also be reached from other devices on the same network using the host machine’s LAN address.

## Application pages

| Path | Page |
| --- | --- |
| `/` | Overview dashboard |
| `/weather` | Weather forecast and solar curve |
| `/over-voltage` | Grid voltage and inverter diagnostics |
| `/billing` | Billing and net-metering analysis |
| `/settings` | Account and plant configuration |

## API routes

The following route handlers are present in `app/api/`:

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account |
| `POST` | `/api/auth/login` | Sign in and set the session cookie |
| `POST` | `/api/auth/logout` | Clear the session |
| `GET` | `/api/auth/me` | Return the signed-in user/session state |
| `GET` | `/api/health` | Return application health status |
| `GET` | `/api/dashboard` | Load a user-scoped dashboard snapshot; may refresh stale integrations in the background |
| `GET` | `/api/telemetry/live` | Fetch current Deye telemetry for the signed-in user |
| `POST` | `/api/deye/login` | Connect/sign in to Deye Cloud |
| `POST` | `/api/deye/sync` | Sync inverter readings and related events |
| `GET`, `POST` | `/api/weather` | Read forecast/history data and refresh weather data |
| `GET` | `/api/analysis` | Return solar analysis data |
| `GET`, `PATCH` | `/api/alerts` | List alerts and update alert state |
| `GET`, `POST` | `/api/billing` | Read and save billing calibration/settings |
| `GET`, `POST`, `PUT`, `PATCH` | `/api/settings` | Read and update user plant settings |
| `GET`, `POST` | `/api/hourly-reports` | Read or create hourly AI reports |
| `POST` | `/api/ai/chat` | Send a user question to Gemini with plant context |
| `GET` | `/api/cron/hourly-ai` | Run scheduled or authenticated daylight analysis |

Most application endpoints require a signed-in session. The cron route accepts a bearer or query secret when configured; set `CRON_SECRET` in production. In the current source, if `CRON_SECRET` is unset and no session is present, the handler can run analysis for all users, so do not expose that configuration publicly.

## Environment variables and settings

`.env.example` lists these variables. Values are intentionally omitted here.

| Variable | Use |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string used by Prisma |
| `AUTH_SECRET` | JWT/session signing secret; the source has a development fallback, so set a unique production value |
| `CRON_SECRET` | Protects `/api/cron/hourly-ai` scheduled calls |
| `DEYE_BASE_URL` | Optional Deye API base URL override; code includes a default India endpoint |
| `DEYE_APP_ID`, `DEYE_APP_SECRET` | Present in `.env.example`; Deye integration details are also represented in per-user plant settings |
| `GEMINI_API_KEY` | Present in `.env.example`; the AI handlers read the per-plant Gemini key from settings/database |

Other plant settings—including Deye account credentials/tokens, station/inverter identifiers, plant location, capacity, roof layout, voltage thresholds, and KSEB tariffs—are stored per user in the Prisma `PlantConfig` model and configured through Settings.

## Vercel deployment notes

The project notes identify Vercel as the deployment target and provide `https://suniq.vercel.app/` as the website URL. `vercel.json` configures one daily cron invocation:

```json
{
  "crons": [
    {
      "path": "/api/cron/hourly-ai",
      "schedule": "30 0 * * *"
    }
  ]
}
```

That expression is a **daily** schedule, even though the endpoint generates hourly reports. The dashboard may also request reports during the day, as implemented in the client. Automatic GitHub-to-Vercel deployment is described in the supplied notes, but no GitHub Actions workflow or Vercel project settings are included in the ZIP.

Set the production environment variables in the Vercel project, especially `DATABASE_URL`, a strong `AUTH_SECRET`, and `CRON_SECRET`. Configure Deye and Gemini access using the app’s plant settings. Verify that the deployed database is PostgreSQL and that the build is pointed at the intended database.

### Build behavior to review

The checked-in `build` script is:

```text
prisma generate && prisma db push && next build
```

This means a deployment build synchronizes the Prisma schema against the database selected by `DATABASE_URL`. Review this behavior before connecting a production database; schema changes should be deliberate and backed up.

The ZIP contains no Dockerfile or `docker-compose.yml`. Deployment commands in this README therefore use the project’s npm and Vercel setup rather than claiming an existing container build.

## Security and operational notes

- The auth module falls back to a fixed development signing secret when `AUTH_SECRET` is missing. Set a unique high-entropy secret before any public deployment.
- The cron endpoint can run analysis for all users when no `CRON_SECRET` is configured. Always set the secret and invoke it with a protected Vercel cron request.
- Prisma `PlantConfig` contains Deye credentials/tokens and a Gemini API key. Secure database access, backups, logs, and key rotation; masking a secret in the Settings UI is not the same as encryption at rest.
- The PWA service worker caches app assets, not `/api` data. Do not rely on it for offline telemetry, billing writes, or AI requests.
- Solar yield, savings, appliance windows, and outage-loss values are estimates. Validate thresholds, panel coefficients, tariffs, and readings with the actual inverter and utility data.
- The ZIP includes `.env` and `.next/` despite ignore rules. Rotate any credentials from the archive, remove generated build output from public releases, and use fresh environment secrets.
- No test script or test suite is included in the package manifest/archive. `npm run lint` is the provided code-check command.
