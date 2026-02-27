import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const SNAPSHOT_PATH = path.resolve(process.cwd(), "data", "snapshot.json");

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

    return NextResponse.json({
      meta: data.meta,
      rpcHealth: data.rpcHealth,
      dataReport: data.dataReport,
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: "Failed to read snapshot", message: e.message },
      { status: 500 }
    );
  }
}
