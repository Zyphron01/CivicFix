import { NextRequest, NextResponse } from "next/server";
import { resolveStorageImageUrl } from "@/lib/storageImageHelper";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const ALLOWED_PREFIXES = ["reports/", "resolutions/"];

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const paths: unknown = body?.paths;

    if (!Array.isArray(paths) || paths.length === 0) {
      return NextResponse.json({ urls: {} });
    }

    const validPaths = paths
      .filter((p): p is string => typeof p === "string")
      .map((p) => p.replace(/^\/+/, ""))
      .filter((p) => p && !p.includes("..") && ALLOWED_PREFIXES.some((prefix) => p.startsWith(prefix)))
      .slice(0, 50);

    const entries = await Promise.all(
      validPaths.map(async (p) => {
        const url = await resolveStorageImageUrl(p);
        return [p, url || null] as const;
      })
    );

    return NextResponse.json({ urls: Object.fromEntries(entries) });
  } catch (err) {
    console.error("POST /api/storage/signed-url error:", err);
    return NextResponse.json({ urls: {} }, { status: 500 });
  }
}
