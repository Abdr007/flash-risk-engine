import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const SNAPSHOT_PATH = path.resolve(process.cwd(), "data", "snapshot.json");

/** Solana base58 address: 32-44 alphanumeric chars, no 0/O/I/l. */
const BASE58_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(request: NextRequest) {
  const position = request.nextUrl.searchParams.get("position");

  if (!position) {
    return NextResponse.json(
      { error: "Missing `position` query parameter" },
      { status: 400 }
    );
  }

  // Validate input format to prevent injection
  if (!BASE58_PATTERN.test(position)) {
    return NextResponse.json(
      { error: "Invalid position address format" },
      { status: 400 }
    );
  }

  try {
    if (!fs.existsSync(SNAPSHOT_PATH)) {
      return NextResponse.json(
        { error: "No snapshot available" },
        { status: 503 }
      );
    }

    const raw = fs.readFileSync(SNAPSHOT_PATH, "utf-8");
    const data = JSON.parse(raw);

    const found = data.positions?.find(
      (p: any) => p.address === position
    );

    if (!found) {
      console.log(`[TRACE] Position not found: ${position.slice(0, 8)}...`);
      return NextResponse.json(
        {
          error: "Position not found",
          availableCount: data.positions?.length || 0,
        },
        { status: 404 }
      );
    }

    console.log(`[TRACE] Served position ${position.slice(0, 8)}...`);

    return NextResponse.json(found, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (err) {
    console.error("[TRACE] Read error:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
