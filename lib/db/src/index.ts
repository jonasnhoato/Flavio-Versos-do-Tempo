import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 20_000,
  connectionTimeoutMillis: 15_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
});

// Prevent idle client disconnects (e.g. Neon scale-to-zero) from crashing the process.
pool.on("error", (err) => {
  console.error("[db] Idle PostgreSQL client error:", err.message);
});

const TRANSIENT_DB_CODES = new Set([
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now (Neon waking up)
  "08000", // connection_exception
  "08003", // connection_does_not_exist
  "08006", // connection_failure
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
]);

function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string; cause?: unknown };
  if (e.code && TRANSIENT_DB_CODES.has(e.code)) return true;
  const msg = (e.message ?? "").toLowerCase();
  if (
    msg.includes("connection terminated") ||
    msg.includes("timeout exceeded when trying to connect") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up") ||
    msg.includes("endpoint is disabled")
  ) {
    return true;
  }
  return e.cause ? isTransientDbError(e.cause) : false;
}

export async function withDbRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !isTransientDbError(err)) throw err;
      await new Promise((r) => setTimeout(r, attempt === 0 ? 600 : 1500));
    }
  }
  throw lastErr;
}

export const db = drizzle(pool, { schema });

export * from "./schema";
