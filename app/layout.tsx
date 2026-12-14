import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";
import { PwaProvider } from "@/components/PwaManager";
import { AuthProvider } from "@/components/AuthProvider";

export const metadata: Metadata = {
  title: "SunIQ — Smart Solar Monitor",
  description:
    "Mobile-first solar PV monitoring, Open-Meteo Kerala weather prediction, 264V grid diagnostics, KSEB net-metering, and Gemini AI assistant.",
  manifest: "/manifest.json",
  applicationName: "SunIQ",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "SunIQ",
  },
  icons: {
    icon: [
      { url: "/logo.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#060A12",
};

const themeScript = `(function(){try{var t=localStorage.getItem('solar-theme');var d=t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <head>
        <meta name="mobile-web-app-capable" content="yes" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-[100dvh] font-sans overflow-x-hidden max-w-full">
        <ThemeProvider>
          <PwaProvider>
            <Suspense fallback={null}>
              <AuthProvider>{children}</AuthProvider>
            </Suspense>
          </PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
