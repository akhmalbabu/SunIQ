<div align="center">

# ☀️ SunIQ
### Smart Solar Monitoring, Grid Protection & AI Diagnostics

[![Live App](https://img.shields.io/badge/Live_Demo-suniq.vercel.app-10B981?style=for-the-badge&logo=vercel&logoColor=white)](https://suniq.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js-16.5.1-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/Neon-PostgreSQL-00E599?style=for-the-badge&logo=postgresql&logoColor=black)](https://neon.tech/)
[![PWA Ready](https://img.shields.io/badge/Mobile-PWA_Ready-6366F1?style=for-the-badge&logo=pwa&logoColor=white)](https://suniq.vercel.app)

**SunIQ** is a cloud-hosted, mobile-first Progressive Web App (PWA) engineered for real-time on-grid solar telemetry, single-phase grid over-voltage protection (`264V+`), automated **KSEB net-metering billing**, weather-correlated generation forecasting, and autonomous **Gemini AI** diagnostics.

</div>

---

## 🏗️ System Architecture & Data Flow

SunIQ bridges inverter telemetry from **Deye Cloud OpenAPI** with **Neon Serverless PostgreSQL**, **Weather APIs**, and **Google Gemini AI** to deliver instant sub-second insights across desktop and mobile devices.

```mermaid
flowchart TB
    subgraph Hardware["⚡ On-Grid Solar Plant"]
        INV["Deye On-Grid Inverter<br/>(Single-Phase L1)"]
        GRID["KSEB Bi-Directional<br/>Net Meter"]
        INV <--> GRID
    end

    subgraph External["☁️ External Cloud APIs"]
        DEYE["Deye Cloud OpenAPI v1.0<br/>(Live & Historical Telemetry)"]
        WTHR["Weather Forecast API<br/>(Irradiance & Cloud Cover)"]
        AI["Google Gemini AI<br/>(Hourly Diagnostics & Chat)"]
    end

    subgraph Core["🚀 SunIQ Engine (Next.js 16 on Vercel)"]
        SYNC["Telemetry & Sync Engine<br/>(Non-Blocking Background Sync)"]
        VOLT["Grid Guard Engine<br/>(264V Over-Voltage Detector)"]
        BILL["KSEB Billing Engine<br/>(3rd-of-Month Cycle Calculator)"]
        CRON["Autonomous AI Reporter<br/>(/api/cron/hourly-ai)"]
    end

    subgraph Storage["🗄️ Cloud Database"]
        DB[("Neon PostgreSQL<br/>(Prisma ORM)")]
    end

    subgraph Client["📱 Apple Liquid Glass PWA UI"]
        UI["5 Interactive Views:<br/>Home • Weather • Grid • Bill • Settings"]
    end

    INV --> DEYE
    DEYE --> SYNC
    WTHR --> SYNC
    SYNC --> VOLT
    SYNC --> BILL
    SYNC <--> DB
    VOLT --> DB
    BILL --> DB
    DB <--> CRON
    CRON <--> AI
    DB <--> UI
```

---

## 📱 Application Views (5-Tab Interface)

SunIQ is designed with an **Apple Liquid Glass 3D UI** organized into five specialized views accessible via the bottom navigation bar:

| View | Primary Function | Key Metrics & Visuals |
| :--- | :--- | :--- |
| **🏠 Home** | Real-Time Solar Command Center | Live PV Generation (`W`), Grid Export/Import (`W`), Home Load (`W`), Today's Yield (`kWh`), Intraday Recharts Power Curve, and AI Health Summary. |
| **🌤️ Weather** | Solar Irradiance & Peak Forecast | Live local temperature, cloud cover percentage, UV/irradiance conditions, and expected daily peak solar generation window. |
| **⚡ Grid** | Single-Phase Voltage & Surge Guard | Real-time L1 Grid Voltage (`V`), DC String Voltage/Current (`V`/`A`), `264V+` High-Voltage Spike Counter, and Inverter Trip Alert Logs. |
| **🧾 Bill** | KSEB Net-Metering & ROI Tracker | Automated 30-day cycle tracking (resets on the **3rd of every month**), Import vs. Export units (`kWh`), Banked/Carried-Forward units, Net Payable/Credit (`₹`), and System Payback ROI. |
| **⚙️ Settings** | Plant, API & Threshold Manager | Configure Deye Cloud API credentials, Station ID, Plant Capacity (`kWp`), Over-Voltage Alert Threshold (`264V`), KSEB Tariff Rates, and Historical Data Sync. |

---

## ⚙️ How It Works (Core Engines)

### 1. Real-Time Telemetry & Non-Blocking Sync
- Fetches live inverter metrics (`generationPowerW`, `gridPowerW`, `purchasePowerW`, `consumptionPowerW`, `todayKwh`, `totalKwh`) via **Deye Cloud OpenAPI v1.0**.
- Uses **non-blocking background synchronization** paired with client-side caching so switching between tabs renders stored PostgreSQL telemetry immediately without waiting on external API latency.

### 2. High-Voltage Grid Protection (`264V` Guard)
- Single-phase grid voltage surges above **264V** cause on-grid inverters to trip and lose peak daytime generation.
- Every telemetry cycle evaluates L1 grid voltage against the configured threshold, logging `VoltageEvent` spikes and `InverterAlert` anomalies so voltage instability patterns can be diagnosed with KSEB.

### 3. KSEB Net-Metering Billing Engine
- Automatically tracks bi-directional energy flow across a **30-day billing cycle resetting on the 3rd of each month**.
- Computes net import/export units, accounts for carried-forward banked units, applies fixed and per-unit tariff rates (`₹`), and estimates cumulative return on investment against total installation cost.

### 4. Autonomous Hourly AI Diagnostics
- Scheduled hourly diagnostics (`6:00 AM – 7:00 PM` via `/api/cron/hourly-ai`) analyze generation efficiency, weather conditions, and grid voltage stability using **Google Gemini AI**.
- Includes an interactive AI assistant for natural-language queries about daily performance, shading/weather drops, and billing projections.

```mermaid
sequenceDiagram
    autonumber
    participant User as 📱 Mobile / Desktop PWA
    participant App as ⚡ Next.js API Routes
    participant DB as 🗄️ Neon PostgreSQL
    participant Deye as ☀️ Deye Cloud API
    participant Gemini as 🤖 Gemini AI

    User->>App: Open SunIQ (Home / Grid / Bill)
    App->>DB: Parallel Query (Promise.all)
    DB-->>App: Latest Telemetry, Voltage Events & KSEB Cycle
    App-->>User: Instant UI Render (<200ms)
    App-)Deye: Async Background Live Sync
    Deye-->>App: Fresh Inverter Readings
    App->>DB: Store Telemetry & Check 264V Threshold
    Note over App,Gemini: Hourly Daytime Diagnostic Cycle (6 AM – 7 PM)
    App->>Gemini: Analyze Generation + Weather + Grid Voltage
    Gemini-->>App: Actionable Solar Health Report
    App->>DB: Save HourlyAiReport
```

---

## 🛠️ Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework** | Next.js 16.5.1 (App Router) | Full-stack React framework & Serverless API routes |
| **Language** | TypeScript | End-to-end type safety across API & UI |
| **Styling & UI** | Tailwind CSS + Lucide Icons | Apple Liquid Glass responsive design & PWA shell |
| **Data Visualization** | Recharts | Intraday power curves, voltage timelines & energy comparisons |
| **ORM & Database** | Prisma ORM + Neon PostgreSQL | Serverless cloud database with schema migrations |
| **Inverter API** | Deye Cloud OpenAPI v1.0 | Live & historical inverter telemetry synchronization |
| **AI Engine** | Google Gemini API | Autonomous hourly diagnostics & interactive solar assistant |
| **Deployment** | Vercel + GitHub | Continuous deployment with global edge/regional routing |

---

## 🔐 Environment Variables

Create a `.env` file in the root directory for local development, or add these keys under **Vercel → Project Settings → Environment Variables**:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `DATABASE_URL` | **Yes** | Neon PostgreSQL connection string (`postgresql://...`) |
| `DEYE_BASE_URL` | Optional | Deye API endpoint (`https://india-developer.deyecloud.com/v1.0`) |
| `DEYE_APP_ID` | Optional | Deye Developer App ID (can also be set in-app via Settings) |
| `DEYE_APP_SECRET` | Optional | Deye Developer App Secret (can also be set in-app via Settings) |
| `GEMINI_API_KEY` | Optional | Google AI Studio API key for AI reports & chat |
| `AUTH_SECRET` | Optional | Secret key for user session & authentication encryption |

---

## 🚀 Getting Started

### 1. Local Development

```bash
# Clone the repository
git clone [https://github.com/akhmalbabu/SunIQ.git](https://github.com/akhmalbabu/SunIQ.git)
cd SunIQ

# Install dependencies
npm install

# Configure environment variables
cp .env.example .env
# Add your DATABASE_URL in .env

# Generate Prisma client & push database schema
npx prisma generate
npx prisma db push

# Start development server
npm run dev
```

Open `http://localhost:3000` in your browser.

### 2. Cloud Deployment (Vercel + Neon)

1. Create a PostgreSQL database on **Neon.tech** (`AWS Asia Pacific - Singapore`) and copy the connection string.
2. Import the **SunIQ** GitHub repository into **Vercel**.
3. Add `DATABASE_URL` (and optional API keys) in Vercel **Environment Variables**.
4. Set Vercel **Function Region** to **Singapore (`sin1`)** for lowest latency with Neon DB.
5. Deploy and open your live URL (`https://suniq.vercel.app`), then configure your Deye credentials and KSEB tariff rates inside **Settings**.

### 3. Install as a Mobile App (PWA)
- **Android (Chrome):** Open `https://suniq.vercel.app` → Tap **Menu (`⋮`) → Install App / Add to Home Screen**.
- **iOS (Safari):** Open `https://suniq.vercel.app` → Tap **Share (`↑`) → Add to Home Screen**.

---

<div align="center">
  <sub>Built for intelligent residential solar monitoring and KSEB net-metering optimization.</sub>
</div>
