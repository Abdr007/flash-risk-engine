import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const SNAPSHOT_PATH = path.resolve(process.cwd(), "data", "snapshot.json");

export async function GET() {
  try {
    if (!fs.existsSync(SNAPSHOT_PATH)) {
      return NextResponse.json(
        {
          error: "No snapshot available",
          message: "Run `npm run snapshot` from the project root to generate data.",
        },
        { status: 503 }
      );
    }

    const raw = fs.readFileSync(SNAPSHOT_PATH, "utf-8");
    const data = JSON.parse(raw);
    return NextResponse.json(data);
  } catch (e: any) {
    return NextResponse.json(
      { error: "Failed to read snapshot", message: e.message },
      { status: 500 }
    );
  }
}
