import { NextResponse } from "next/server";
import { ensureClaimsSchema, getDb } from "@/lib/claims-db";

export const runtime = "nodejs";

export async function GET() {
  try {
    await ensureClaimsSchema();
    await getDb().query("SELECT 1");
    return NextResponse.json({
      ok: true,
      service: "suretag",
      database: "ready",
      timestamp: new Date().toISOString(),
      registryConfigured: Boolean(process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS),
      xLayerChainId: 196,
    });
  } catch (error) {
    console.error("SureTag health check failed", error);
    return NextResponse.json({
      ok: false,
      service: "suretag",
      database: "unavailable",
      timestamp: new Date().toISOString(),
    }, { status: 503 });
  }
}
