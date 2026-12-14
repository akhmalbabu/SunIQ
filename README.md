<div align="center">

# ☀️ SunIQ
### AI-Powered Solar Digital Twin, Live Weather Prediction Engine & KSEB Net-Metering Intelligence

[![Next.js](https://img.shields.io/badge/Next.js-App_Router-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-3D_Digital_Twin-000000?style=for-the-badge&logo=three.js&logoColor=white)](https://threejs.org/)
[![Prisma](https://img.shields.io/badge/Prisma-PostgreSQL-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-Liquid_Glass_UI-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Vercel](https://img.shields.io/badge/Vercel-Live_Deployment-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://suniq.vercel.app)

**Real-time telemetry, 3D solar energy circulation, live weather-adjusted generation forecasting, and KSEB net-metering analytics engineered for a 5.0 kWp Deye On-Grid Solar System in Kerala.**

[Architecture & Flow](#-system-architecture--data-flow) • [Core Innovations](#-core-features--innovations) • [Calculation Engine](#-prediction--calculation-pipeline) • [Project Structure](#-project-structure) • [Setup & Deployment](#-installation--local-setup)

</div>

---

## 🏗️ System Architecture & Data Flow

SunIQ eliminates hardcoded daylight hours, static bell curves, and guessed household base loads. Every widget is driven by live telemetry from **Deye Cloud**, **Weather API**, and **PostgreSQL**:

```mermaid
flowchart TD
    subgraph External["🌐 Live Data Sources"]
        DEYE["⚡ Deye Cloud Inverter API\n(PV DC W, AC Out W, Grid L1 V, GPS)"]
        WEATHER["🌦️ Live Weather API\n(Sunrise/Sunset, Cloud %, Irradiance, Rain mm, CAPE)"]
        DB[("🗄️ Neon PostgreSQL + Prisma\n(Account Sync, 3D Roof Layout, Grid Logs)")]
    end

    subgraph Engine["🧠 SunIQ Unified Intelligence Engine"]
        ASTRO["🧭 Astronomical & GPS Engine\n(Unclamped Sunrise–Sunset Bounds, Sun Azimuth & Elevation)"]
        SOLAR_CALC["📈 Weather-Driven Solar Forecaster\n(Cloud & Thermal Derating, Dynamic Peak Window)"]
        REAL_MATH["🔌 No-CT Pure Real-Data Math\n(DC→AC Efficiency, KSEB Calibration, >253V Surge Guard)"]
    end

    subgraph UI["🖥️ Apple Liquid Glass Dashboard & Modules"]
        THREE["🏠 4-Corner 3D Energy Visualizer\n(Single Sun-Path, Single-Roof Columns, Shadow Profiler)"]
        ADVISOR["🧺 Smart Appliance Window Advisor\n(Pump, Washing Machine, Iron, EV Surplus Windows)"]
        CLEAN["🌧️ Panel Cleaning & Rain Auto-Reset\n(Dry-Day Counter, >3mm Rain Auto-Reset)"]
        GRID["⚠️ KSEB Grid Loss & 24h Voltage Heatmap\n(Outage/Trip kWh & ₹ Loss + Lightning Alert)"]
        AI_PDF["🤖 Daylight AI Diagnostics & Monthly PDF\n(Sunrise–Sunset Cron + One-Click PDF Report)"]
    end

    DEYE --> ASTRO
    DEYE --> REAL_MATH
    WEATHER --> ASTRO
    WEATHER --> SOLAR_CALC
    WEATHER --> CLEAN
    WEATHER --> GRID
    DB <--> THREE
    DB <--> GRID

    ASTRO --> THREE
    ASTRO --> SOLAR_CALC
    ASTRO --> AI_PDF
    SOLAR_CALC --> ADVISOR
    SOLAR_CALC --> AI_PDF
    REAL_MATH --> THREE
    REAL_MATH --> GRID
    REAL_MATH --> AI_PDF
```

---

## ✨ Core Features & Innovations

| Module | Key Capabilities | Live Inputs Used |
| :--- | :--- | :--- |
| **🏠 4-Corner 3D Energy Circulation** | Transparent `Three.js` WebGL canvas blended natively into the dark UI with full top sun-glow headroom, animated energy tubes (**Yellow** Sunbeams → **Blue** DC → **Green** KSEB Export), and an `ErrorBoundary` 2D fallback. | Deye PV DC `W`, AC Out `W`, Grid `V` |
| **📐 Cross-Device Single-Roof Configurator** | Syncs via user database account across desktop & mobile. Configure `Columns` (`1–10`) and per-column `Rows` (`1–10`, e.g., `5 + 4 = 9 Panels`) on a single roof slope. | Prisma User Settings (`panelLayoutConfig`) |
| **☀️ Single Dynamic Sun-Path** | Auto-reads Deye GPS (`Lat/Lng`), detects Kerala seasons (`Winter`, `Summer`, `SW Monsoon`, `NE Monsoon`), and renders **one** golden trajectory bounded by today's exact Sunrise & Sunset. | Deye GPS + Date + Solar Geometry |
| **📈 Weather-Driven Solar Curve & Peak Time** | Replaces static `5 AM–8 PM` curves with live hourly weather-adjusted `kW` predictions (`0 kW` outside Sunrise–Sunset) and dynamically shifts **Peak Time** when clouds roll in. | Hourly `cloud_cover %`, `radiation`, `temp` |
| **🧺 Smart Appliance Window Advisor** | Standalone dashboard card identifying surplus solar windows (`>= 1.5 kW`) to run **Water Pump**, **Washing Machine**, **Iron Box**, and **EV Charger** on 100% solar power. | Live Hourly Solar Surplus Curve |
| **🌧️ Smart Panel Cleaning & Rain Alert** | Counts consecutive dry days since the last rainfall `> 3.0 mm` (auto-resets on rain or **"Mark Cleaned Today"**) and alerts when dust loss exceeds expected clear-sky output. | Daily Precipitation (`mm`) + Clear-Sky `kW` |
| **🌒 3D Shadow Profiler & Panel Health** | Detects recurring directional shading by comparing actual `kW` across `Sun Azimuth/Elevation` buckets, highlights shaded roof edges in 3D, and tracks **Panel Health (%)**. | Deye `kW` vs. Clear-Sky Azimuth Model |
| **⚠️ KSEB Grid Loss & 24h Voltage Heatmap** | Logs daytime KSEB power cuts (`0V`) and high-voltage inverter trips (`> 253V / 264V`), calculates lost `kWh` & `₹`, renders a 24h color-coded voltage heatmap, and warns of nearby thunderstorms. | Grid L1 `V`, Inverter Status, Weather `CAPE` |
| **🤖 Daylight AI & Monthly PDF Report** | Runs AI diagnostics strictly during active `[Sunrise, Sunset)` hours using live weather context, paired with KSEB billing, ROI tracking, and **One-Click Monthly PDF Reports**. | Deye Telemetry + Hourly Weather + Billing |

---

## 🧮 Prediction & Calculation Pipeline

How SunIQ processes raw sensor and weather data every cycle:

```mermaid
sequenceDiagram
    autonumber
    participant Deye as Deye Cloud API
    participant Weather as Live Weather API
    participant Engine as SunIQ Math Engine
    participant Dash as 3D & Analytics UI

    Deye->>Engine: Synced GPS (Lat/Lng), PV DC (W), AC Out (W), L1 Voltage (V)
    Weather->>Engine: Exact Sunrise/Sunset, Hourly Cloud %, Radiation, Temp, Rain (mm)
    Engine->>Engine: Compute Unclamped Bounds: startHour = floor(sunrise), endHour = ceil(sunset)
    Engine->>Engine: Apply Cloud & Thermal Derating (-0.4%/°C > 25°C) for 5.0 kWp Array
    Engine->>Engine: Identify True Weather-Adjusted Peak Window & Appliance Surplus Slots
    Engine->>Engine: Check Grid Trips (>253V or 0V Daytime) & Dry-Day Rain Counter (>3.0mm)
    Engine->>Dash: Update 3D Sun-Path, 4-Corner HUD, Solar Curve, Heatmaps & AI Context
```

### Key Formulas Implemented
- **Daylight Bounds (Zero Hardcoded Clamps):**
  $$\text{startHour} = \lfloor \text{Sunrise}_{\text{local}} \rfloor, \quad \text{endHour} = \lceil \text{Sunset}_{\text{local}} \rceil$$
- **No-CT Pure Inverter Efficiency:**
  $$\eta_{\text{inv}} (\%) = \left( \frac{P_{\text{AC, out}}}{P_{\text{DC, in}}} \right) \times 100 \quad (\text{when } P_{\text{DC, in}} > 0)$$
- **KSEB Outage / Over-Voltage Trip Loss:**
  $$\text{Lost kWh} = P_{\text{expected, weather}}(t) \times \Delta t_{\text{outage}}, \quad \text{Lost ₹} = \text{Lost kWh} \times \text{Tariff}_{\text{KSEB}}$$

---

## 📂 Project Structure

```text
SunIQ/
├── app/
│   ├── api/
│   │   ├── cron/hourly-ai/       # Unclamped Sunrise–Sunset AI diagnostic endpoint
│   │   ├── deye/                 # Deye Cloud inverter & station GPS telemetry routes
│   │   ├── weather/              # Live hourly forecast, sunrise/sunset & storm ingestion
│   │   └── settings/             # Cross-device database persistence for 3D roof layout
│   ├── dashboard/                # Main view: 4-Corner 3D Hero, Appliance Advisor, Charts
│   ├── weather/                  # Live Weather-Driven Hourly Solar Curve & Peak Predictor
│   ├── grid/                     # KSEB Voltage Guard, 24h Heatmap & Outage Loss Tracker
│   └── billing/                  # KSEB 60-day Net-Metering, ROI Tracker & Monthly PDF
├── components/
│   ├── 3d/                       # Three.js isometric house, single-roof panels & shadow overlay
│   └── ui/                       # Apple Liquid Glass cards, ErrorBoundary & PDF generator
├── lib/
│   ├── solar-math.ts             # Astronomical Sun Azimuth/Elevation & Sunrise/Sunset engine
│   └── weather-prediction.ts     # Cloud/temperature derating & surplus window analyzer
├── prisma/
│   └── schema.prisma             # PostgreSQL models for telemetry, logs & synced layouts
└── vercel.json                   # Hobby-compatible daily cron schedule ("30 0 * * *")
```

---

## 🚀 Installation & Local Setup

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/akhmalbabu/SunIQ.git
cd SunIQ
npm install
```

### 2. Configure Environment Variables
Create a `.env` file in the root directory:
```env
# Database (Neon PostgreSQL)
DATABASE_URL="postgresql://user:password@host/suniq?sslmode=require"

# Authentication
NEXTAUTH_SECRET="your-nextauth-secret"
NEXTAUTH_URL="http://localhost:3000"

# Deye Cloud API Credentials
DEYE_APP_ID="your-deye-app-id"
DEYE_APP_SECRET="your-deye-app-secret"
DEYE_USERNAME="your-deye-email"
DEYE_PASSWORD="your-deye-password"
DEYE_STATION_ID="your-station-id"

# AI Diagnostics & Cron Protection
OPENAI_API_KEY="your-openai-api-key"
CRON_SECRET="your-random-cron-secret"
```

### 3. Initialize Database & Start Development Server
```bash
npx prisma generate
npx prisma db push
npm run dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.

---

## ☁️ Vercel Deployment & Cron Workflow

```mermaid
flowchart LR
    PUSH["GitHub Push (main)"] --> VERCEL["Vercel Build & Deploy\n(suniq.vercel.app)"]
    VERCEL --> CRON["vercel.json Daily Trigger\n(30 0 * * * • Hobby Plan Safe)"]
    VERCEL --> CATCHUP["Dashboard Client Auto-Catchup\n(Triggers current hour AI if missing during daylight)"]
    CRON --> API["/api/cron/hourly-ai\n(Runs strictly between Sunrise & Sunset)"]
    CATCHUP --> API
```

- **Vercel Hobby Plan Compatibility:** `vercel.json` uses a single daily cron schedule (`"30 0 * * *"`) so deployments succeed without Pro-plan cron restrictions.
- **Zero-Delay Daylight AI:** Opening the dashboard during active `[startHour, endHour)` daylight hours automatically triggers `/api/cron/hourly-ai` if the current hour's report hasn't been generated yet.

---

<div align="center">
  <sub>Built with ❤️ for Clean Solar Energy & Smart Grid Intelligence in Kerala</sub>
</div>
