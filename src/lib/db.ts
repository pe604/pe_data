import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { dbSettings, env } from "@/lib/env";
import { pgSsl } from "@/lib/db-config";
import { perfOn, perfSql, recordQuery } from "@/lib/server/perf";

function createClient() {
  const adapter = new PrismaPg(
    { connectionString: dbSettings.url, ssl: pgSsl(dbSettings), max: env.DB_POOL_MAX, connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS },
    dbSettings.schema ? { schema: dbSettings.schema } : undefined,
  );
  const client = new PrismaClient({ adapter, ...(perfSql ? { log: [{ emit: "event" as const, level: "query" as const }] } : {}) });
  if (perfSql) {
    // Performance audit, PERF_LOG=sql only: each query's SQL and duration, for EXPLAIN. The SQL has $1-style
    // placeholders; parameter values are never logged.
    (client as unknown as { $on: (e: "query", cb: (q: { query: string; duration: number }) => void) => void }).$on("query", (q) =>
      console.log(`[perf-sql] ${q.duration}ms ${q.query.replace(/\s+/g, " ").slice(0, 2000)}`),
    );
  }
  // Performance audit: time every operation (model.op and duration only). A no-op unless PERF_LOG is set.
  return client.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        if (!perfOn) return query(args);
        const start = performance.now();
        try {
          return await query(args);
        } finally {
          recordQuery(`${model ?? "raw"}.${operation}`, start, performance.now());
        }
      },
    },
  });
}

type Db = ReturnType<typeof createClient>;
const globalForPrisma = globalThis as unknown as { prisma?: Db };

export const db = globalForPrisma.prisma ?? createClient();
if (env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
