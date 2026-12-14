# ☀️ SunIQ — AI-Powered Solar Monitoring, 3D Digital Twin & KSEB Net-Metering Intelligence

**SunIQ** is a full-stack solar telemetry, 3D energy visualization, and predictive analytics platform engineered for residential on-grid solar installations (**5.0 kWp**, **Deye On-Grid Inverter**, and **KSEB Net Metering** in Kerala, India).

Instead of relying on static bell curves, hardcoded daylight hours, or guessed household base loads, SunIQ unifies **live Deye Cloud inverter telemetry**, **real-time Weather API forecasts**, and **astronomical solar geometry** into a single real-time intelligence engine.

---

## ✨ Core Features & Innovations

### 1. Seamless 4-Corner 3D Energy Circulation & Single Dynamic Sun-Path (`Three.js`)
- **Native Liquid Glass Integration:** Transparent `Three.js` WebGL canvas (`alpha: true`) with radial edge blending and full camera headroom so the sun, radial halo, and sun-path arc render cleanly without box borders or top clipping.
- **Single Astronomical Sun-Path:** Automatically reads synced Deye Cloud GPS coordinates (`locationLat`, `locationLng`), detects the active season (`Winter`, `Summer`, `Southwest Monsoon`, `Northeast Monsoon`), and renders one dynamic golden trajectory bounded by today's exact **Sunrise** and **Sunset**.
- **Animated 3D Energy Tubes:** Visualizes live **Yellow Sunbeams** (Sun → Roof Array), **Blue DC Flow** (Panels → Deye Inverter), and **Green AC Grid Flow** (Inverter → KSEB Net Meter & Utility Pole), with a crash-proof React `ErrorBoundary` 2D fallback for non-WebGL mobile browsers.
- **Cross-Device Synced Single-Roof Configurator:** Account-synced database settings allowing custom `Columns` (`1–10`) and per-column `Rows` (`1–10`, default `Column 1: 5 Rows + Column 2: 4 Rows = 9 Panels`) on a single roof slope across desktop and mobile.

### 2. Live Weather-Driven & Unclamped Sunrise–Sunset Prediction Engine
- **Zero Hardcoded Hour Clamps:** Dynamically computes `startHour = Math.floor(sunrise)` and `endHour = Math.ceil(sunset)` from live Weather API data + astronomical solar math—automatically shifting earlier for early sunrises and extending past 7:00 PM for late sunsets.
- **Weather-Adjusted Hourly Solar Curve & Dynamic Peak Time:** Calculates hourly expected `kW` and daily expected yield (`kWh`) using live `shortwave_radiation` / solar elevation, `cloud_cover %`, `precipitation`, and `temperature_2m` thermal derating, dynamically identifying the true **Peak Solar Window**.
- **Autonomous Hourly AI Diagnostics (`/api/cron/hourly-ai`):** Evaluates inverter performance strictly during active daylight `[startHour, endHour)` windows using live hourly cloud/rain reports to separate expected weather drops from true hardware or shading anomalies.

### 3. Pure Real-Data Inverter Math & No-CT KSEB Calibration
- Eliminates fabricated base-load estimates when no physical CT clamp is installed (`External CT Sensor = OFF`).
- Displays direct **Deye PV DC Input (`W`)**, **Inverter AC Output (`W`)**, **DC-to-AC Conversion Efficiency (`%`)**, **KSEB Net Meter Calibration**, and **Grid L1 Voltage (`V`)** with `264V+` surge protection.

### 4. Standalone Smart Appliance Window Advisor
- Dedicated dashboard card analyzing today's live weather-adjusted solar surplus curve to recommend optimal zero-import run windows for high-draw appliances (**Water Pump / Motor**, **Washing Machine**, **Iron Box**, and **EV Charger**).

### 5. Smart Panel Cleaning & Rain Auto-Reset Alert
- Tracks consecutive dry days using live Weather API daily rainfall (`> 3.0 mm` automatically resets the dry-day counter to `0`) alongside clear-sky performance trends, alerting when panel washing is recommended with a one-click **"Mark Cleaned Today"** reset.

### 6. 3D Shadow Profiler & Panel Efficiency Health (`%`)
- Compares actual Deye generation against clear-sky astronomical `Sun Azimuth` and `Sun Elevation` buckets to detect recurring directional shading, highlights affected roof edges directly in the 3D scene, and tracks temperature-normalized **Panel Efficiency Health (`%`)**.

### 7. KSEB Grid Outage & Over-Voltage Trip Loss Tracker + 24-Hour Voltage Heatmap
- **Daytime Grid Loss Log:** Detects daytime KSEB power outages (`0V`) and high-voltage inverter trips (`> 253V / 264V`), calculating lost `kWh` and `₹` based on weather-adjusted expected output.
- **24-Hour Voltage Heatmap:** Color-coded hourly grid voltage profile (`Safe 215–249V`, `Elevated 250–253V`, `High-Voltage Spike > 253V`).

### 8. KSEB Net-Metering Billing, ROI Tracker, AI Chat & Monthly PDF Report
- Tracks 60-day KSEB billing cycles, annual banking settlement, cumulative ROI payback progress, conversational AI diagnostics, and **One-Click Monthly Solar & KSEB PDF Reports**.

---

## 🛠️ Tech Stack

- **Framework:** Next.js (App Router) & TypeScript
- **Styling & UI:** Tailwind CSS (Apple Liquid Glass Dark UI) & Lucide Icons
- **3D Engine:** Three.js (`three`, `@types/three`) with procedural geometry
- **Database & ORM:** PostgreSQL (Neon) + Prisma ORM
- **Integrations:** Deye Cloud API, Open-Meteo / Weather API, AI Diagnostics API
- **Deployment:** Vercel (Hobby-plan compatible cron + client daylight auto-catchup)

---

## 🚀 Local Setup & Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/akhmalbabu/SunIQ.git
   cd SunIQ
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   Create a `.env` file in the root directory and add your credentials:
   ```env
   DATABASE_URL="postgresql://..."
   NEXTAUTH_SECRET="your-auth-secret"
   NEXTAUTH_URL="http://localhost:3000"

   # Deye Cloud API Credentials
   DEYE_APP_ID="your-deye-app-id"
   DEYE_APP_SECRET="your-deye-app-secret"
   DEYE_USERNAME="your-deye-email"
   DEYE_PASSWORD="your-deye-password"
   DEYE_STATION_ID="your-station-id"

   # AI Diagnostics & Cron Security
   OPENAI_API_KEY="your-ai-api-key"
   CRON_SECRET="your-cron-secret"
   ```

4. **Push Prisma schema & run the development server:**
   ```bash
   npx prisma generate
   npx prisma db push
   npm run dev
   ```
   Open `http://localhost:3000` in your browser.

---

## ☁️ Deployment Notes (Vercel)

- `vercel.json` is configured with a daily cron schedule (`"30 0 * * *"`) to remain compatible with **Vercel Hobby** plan limits.
- Active daylight hourly AI diagnostics (`/api/cron/hourly-ai`) automatically trigger via client-side daylight catch-up when opening the dashboard during `[startHour, endHour)` or via an external hourly scheduler (`cron-job.org` / GitHub Actions) passing `Authorization: Bearer <CRON_SECRET>`.
