import { NextRequest, NextResponse } from "next/server";

/**
 * In-memory rate limit store.
 * In a multi-instance deployment, replace with Redis.
 *
 * Structure: Map<ip, { count: number, resetAt: number }>
 */
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();
const traceRateLimitStore = new Map<string, { count: number; resetAt: number }>();

const RATE_LIMIT_WINDOW_MS = 60_000;
const GENERAL_LIMIT = parseInt(process.env.RATE_LIMIT_PER_MINUTE || "60", 10);
const TRACE_LIMIT = parseInt(process.env.RATE_LIMIT_TRACE_PER_MINUTE || "10", 10);

/** Periodically clean expired entries to prevent memory leak. */
let lastCleanup = Date.now();
function cleanupIfNeeded() {
  const now = Date.now();
  if (now - lastCleanup < 60_000) return;
  lastCleanup = now;
  for (const [key, val] of rateLimitStore) {
    if (val.resetAt < now) rateLimitStore.delete(key);
  }
  for (const [key, val] of traceRateLimitStore) {
    if (val.resetAt < now) traceRateLimitStore.delete(key);
  }
}

function checkRateLimit(
  store: Map<string, { count: number; resetAt: number }>,
  ip: string,
  limit: number
): { allowed: boolean; remaining: number; resetAt: number } {
  cleanupIfNeeded();
  const now = Date.now();
  const record = store.get(ip);

  if (!record || record.resetAt < now) {
    const resetAt = now + RATE_LIMIT_WINDOW_MS;
    store.set(ip, { count: 1, resetAt });
    return { allowed: true, remaining: limit - 1, resetAt };
  }

  record.count++;
  if (record.count > limit) {
    return { allowed: false, remaining: 0, resetAt: record.resetAt };
  }

  return { allowed: true, remaining: limit - record.count, resetAt: record.resetAt };
}

function getClientIp(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const ip = getClientIp(request);
  const start = Date.now();

  // Only rate-limit API routes
  if (pathname.startsWith("/api/")) {
    // Choose rate limit store based on endpoint
    const isTrace = pathname.startsWith("/api/trace");
    const store = isTrace ? traceRateLimitStore : rateLimitStore;
    const limit = isTrace ? TRACE_LIMIT : GENERAL_LIMIT;

    const result = checkRateLimit(store, ip, limit);

    if (!result.allowed) {
      const retryAfter = Math.ceil((result.resetAt - Date.now()) / 1000);
      console.warn(
        `[RATE_LIMIT] ${ip} ${request.method} ${pathname} — exceeded ${limit}/min`
      );
      return new NextResponse(
        JSON.stringify({ error: "Too many requests", retryAfter }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(retryAfter),
            "X-RateLimit-Limit": String(limit),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
          },
        }
      );
    }

    // Request logging for API routes
    const response = NextResponse.next();
    response.headers.set("X-RateLimit-Limit", String(limit));
    response.headers.set("X-RateLimit-Remaining", String(result.remaining));
    response.headers.set("X-RateLimit-Reset", String(Math.ceil(result.resetAt / 1000)));

    // Log after response (approximate — middleware can't measure route handler time)
    console.log(
      `[API] ${ip} ${request.method} ${pathname} — ${Date.now() - start}ms middleware`
    );

    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
