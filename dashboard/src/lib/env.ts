/**
 * Server-side environment configuration.
 *
 * This module validates and exports all environment variables.
 * It must ONLY be imported in server-side code (API routes, middleware).
 * Importing this in a "use client" component will fail at build time.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
      `See .env.production.example for configuration.`
    );
  }
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed)) {
    throw new Error(`Environment variable ${name} must be an integer, got: ${raw}`);
  }
  return parsed;
}

/** Validated server-side configuration. */
export const env = {
  /** Solana RPC endpoint. Required in production. */
  get rpcUrl(): string {
    if (process.env.NODE_ENV === "production") {
      return required("RPC_URL");
    }
    return optional("RPC_URL", "https://api.mainnet-beta.solana.com");
  },

  /** RPC commitment level. */
  rpcCommitment: optional("RPC_COMMITMENT", "confirmed") as
    | "processed"
    | "confirmed"
    | "finalized",

  /** Deterministic mode flag. */
  deterministic: optional("DETERMINISTIC_MODE", "true") === "true",

  /** Accounts per RPC batch. */
  rpcBatchSize: optionalInt("RPC_BATCH_SIZE", 100),

  /** Max concurrent batches. */
  maxParallelBatches: optionalInt("MAX_PARALLEL_BATCHES", 5),

  /** Snapshot auto-refresh interval in seconds. 0 = disabled. */
  snapshotRefreshInterval: optionalInt("SNAPSHOT_REFRESH_INTERVAL", 300),

  /** API rate limit per IP per minute. */
  rateLimitPerMinute: optionalInt("RATE_LIMIT_PER_MINUTE", 60),

  /** Trace rate limit per IP per minute. */
  rateLimitTracePerMinute: optionalInt("RATE_LIMIT_TRACE_PER_MINUTE", 10),

  /** Secret for protected endpoints. */
  get apiSecret(): string {
    if (process.env.NODE_ENV === "production") {
      return required("API_SECRET");
    }
    return optional("API_SECRET", "dev-secret-not-for-production");
  },

  /** Server port. */
  port: optionalInt("PORT", 3000),

  /** Whether we're in production. */
  isProduction: process.env.NODE_ENV === "production",
};

/**
 * Redacted config for logging. Never logs secrets.
 */
export function redactedConfig(): Record<string, string> {
  return {
    rpcUrl: env.rpcUrl.replace(/\/\/(.+?)@/, "//***@").replace(/(api_key|key|token)=([^&]+)/gi, "$1=***"),
    rpcCommitment: env.rpcCommitment,
    deterministic: String(env.deterministic),
    rpcBatchSize: String(env.rpcBatchSize),
    maxParallelBatches: String(env.maxParallelBatches),
    snapshotRefreshInterval: String(env.snapshotRefreshInterval),
    rateLimitPerMinute: String(env.rateLimitPerMinute),
    rateLimitTracePerMinute: String(env.rateLimitTracePerMinute),
    apiSecret: env.apiSecret ? "***SET***" : "NOT SET",
    port: String(env.port),
    nodeEnv: process.env.NODE_ENV || "development",
  };
}
