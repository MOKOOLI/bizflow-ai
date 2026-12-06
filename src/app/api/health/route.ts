import { NextResponse } from "next/server";
import { checkDatabase } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const base = {
    service: "bizflow-ai",
    timestamp: new Date().toISOString()
  };

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ ...base, status: "degraded", database: "not_configured" }, { status: 503 });
  }

  try {
    const db = await checkDatabase();
    return NextResponse.json({ ...base, status: "ok", database: "connected", database_name: db.database });
  } catch {
    return NextResponse.json({ ...base, status: "degraded", database: "unavailable" }, { status: 503 });
  }
}
