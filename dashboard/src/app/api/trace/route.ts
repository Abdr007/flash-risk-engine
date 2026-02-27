import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const SNAPSHOT_PATH = path.resolve(process.cwd(), "data", "snapshot.json");

export async function GET(request: NextRequest) {
  const position = request.nextUrl.searchParams.get("position");

  if (!position) {
    return NextResponse.json(
      { error: "Missing `position` query parameter" },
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
      return NextResponse.json(
        {
          error: "Position not found",
          message: `No position with address ${position} in current snapshot.`,
          availableCount: data.positions?.length || 0,
        },
        { status: 404 }
      );
    }

    return NextResponse.json(found);
  } catch (e: any) {
    return NextResponse.json(
      { error: "Failed to read snapshot", message: e.message },
      { status: 500 }
    );
  }
}
