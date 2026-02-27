import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const SNAPSHOT_PATH = path.resolve(process.cwd(), "data", "snapshot.json");

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const start = Date.now();
  let status: "ok" | "degraded" | "error" = "ok";
  let snapshotAge: number | null = null;
  let lastSnapshotDuration: number | null = null;
  let errorRate: number | null = null;
  let rpcReachable = false;
  let totalPositions: number | null = null;

  try {
    // Check snapshot file exists and is readable
    if (!fs.existsSync(SNAPSHOT_PATH)) {
      status = "error";
    } else {
      const stat = fs.statSync(SNAPSHOT_PATH);
      snapshotAge = Date.now() - stat.mtimeMs;

      const raw = fs.readFileSync(SNAPSHOT_PATH, "utf-8");
      const data = JSON.parse(raw);

      lastSnapshotDuration = data.meta?.durationMs ?? null;
      errorRate = data.rpcHealth?.errorRate ?? null;
      totalPositions = data.summary?.totalPositions ?? null;

      // RPC was reachable if snapshot was generated successfully
      rpcReachable = data.rpcHealth?.status === "OK";

      // Snapshot older than 15 minutes = degraded
      if (snapshotAge > 15 * 60 * 1000) {
        status = "degraded";
      }

      // Error rate above 5% = degraded
      if (errorRate !== null && errorRate > 5) {
        status = "degraded";
      }
    }
  } catch {
    status = "error";
  }

  const responseTime = Date.now() - start;

  const body = {
    status,
    rpcReachable,
    lastSnapshotDuration,
    snapshotAgeSeconds: snapshotAge !== null ? Math.round(snapshotAge / 1000) : null,
    errorRate,
    totalPositions,
    responseTimeMs: responseTime,
    memoryUsage: {
      heapUsed: process.memoryUsage().heapUsed,
      rss: process.memoryUsage().rss,
    },
    timestamp: new Date().toISOString(),
  };

  const httpStatus = status === "error" ? 503 : status === "degraded" ? 200 : 200;

  return NextResponse.json(body, {
    status: httpStatus,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}
