import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuth } from "@/lib/auth";
import { isValidTimeZone } from "@/lib/timezone";

export interface LocationSearchResult {
  id: number;
  name: string;
  admin1: string;
  country: string;
  displayLabel: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

interface OpenMeteoGeocodingItem {
  id?: number;
  name?: string;
  admin1?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
}

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) {
    return NextResponse.json(
      { results: [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const url =
      `https://geocoding-api.open-meteo.com/v1/search` +
      `?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json(
        { results: [], error: "Location search service unavailable." },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const json = (await res.json()) as { results?: OpenMeteoGeocodingItem[] };
    const rawItems = Array.isArray(json.results) ? json.results : [];

    const results: LocationSearchResult[] = rawItems
      .filter(
        (item) =>
          typeof item.name === "string" &&
          typeof item.latitude === "number" &&
          typeof item.longitude === "number" &&
          Number.isFinite(item.latitude) &&
          Number.isFinite(item.longitude)
      )
      .map((item, idx) => {
        const name = item.name!.trim();
        const admin1 = item.admin1?.trim() ?? "";
        const country = item.country?.trim() ?? "";
        const parts = [name, admin1, country].filter(Boolean);
        const tz = isValidTimeZone(item.timezone) ? item.timezone.trim() : "UTC";
        return {
          id: typeof item.id === "number" ? item.id : idx,
          name,
          admin1,
          country,
          displayLabel: parts.join(", "),
          latitude: Number(item.latitude!.toFixed(6)),
          longitude: Number(item.longitude!.toFixed(6)),
          timezone: tz,
        };
      });

    return NextResponse.json(
      { results },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Location search API error:", error);
    return NextResponse.json(
      { results: [], error: "Failed to search locations." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
