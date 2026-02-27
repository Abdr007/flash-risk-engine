import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const SNAPSHOT_PATH = path.resolve(process.cwd(), "data", "snapshot.json");

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    if (!fs.existsSync(SNAPSHOT_PATH)) {
      return NextResponse.json(
        { error: "No snapshot available" },
        { status: 503 }
      );
    }

    const raw = fs.readFileSync(SNAPSHOT_PATH, "utf-8");
    const data = JSON.parse(raw);

    return NextResponse.json(
      {
        meta: data.meta,
        rpcHealth: data.rpcHealth,
        dataReport: data.dataReport,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (err) {
    console.error("[DATA_REPORT] Read error:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
