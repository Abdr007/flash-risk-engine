import { NextRequest, NextResponse } from "next/server";
import { execSync } from "child_process";
import path from "path";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * POST /api/refresh
 *
 * Protected endpoint that triggers snapshot regeneration.
 * Requires Authorization: Bearer <API_SECRET> header.
 * Runs the engine as a child process server-side.
 */
export async function POST(request: NextRequest) {
  // Authenticate
  const authHeader = request.headers.get("authorization");
  const expectedSecret = process.env.API_SECRET;

  if (!expectedSecret) {
    console.error("[REFRESH] API_SECRET not configured");
    return NextResponse.json(
      { error: "Endpoint not configured" },
      { status: 503 }
    );
  }

  if (!authHeader || authHeader !== `Bearer ${expectedSecret}`) {
    console.warn("[REFRESH] Unauthorized attempt");
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  const start = Date.now();

  try {
    const projectRoot = path.resolve(process.cwd(), "..");
    const snapshotPath = path.resolve(process.cwd(), "data", "snapshot.json");

    // Build the command with environment passthrough
    const rpcUrl = process.env.RPC_URL;
    if (!rpcUrl) {
      return NextResponse.json(
        { error: "RPC_URL not configured" },
        { status: 503 }
      );
    }

    const cmd = `cd "${projectRoot}" && RPC_URL="${rpcUrl}" npx ts-node src/cli.ts --json "${snapshotPath}"`;

    console.log("[REFRESH] Starting snapshot generation...");
    execSync(cmd, {
      timeout: 120_000, // 2 minute hard timeout
      stdio: "pipe",
      env: { ...process.env, RPC_URL: rpcUrl },
    });

    const duration = Date.now() - start;
    console.log(`[REFRESH] Snapshot generated in ${duration}ms`);

    return NextResponse.json({
      status: "ok",
      durationMs: duration,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const duration = Date.now() - start;
    console.error(
      `[REFRESH] Failed after ${duration}ms:`,
      err instanceof Error ? err.message : "unknown"
    );
    return NextResponse.json(
      { error: "Snapshot generation failed", durationMs: duration },
      { status: 500 }
    );
  }
}
