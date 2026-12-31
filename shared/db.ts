import { attachDatabasePool } from "@vercel/functions";
import { Pool, types, type PoolClient } from "pg";
import { env } from "@/shared/env";

/** Server-only. All database access goes through `sql`, which always sends values separately from the query. */

const globalStore = globalThis as { elevatrPool?: Pool };

function createPool() {
  if (!env.databaseUrl) throw new Error("DATABASE_URL is missing. Add it to .env.local, then run: npm run db:apply");
  const pool = new Pool({ connectionString: env.databaseUrl, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 20_000 });
  // A sleeping database drops idle connections. The next query opens a new one.
  pool.on("error", (error) => console.warn("[db] Idle connection closed:", error.message));
  attachDatabasePool(pool);
  return pool;
}

/** Created on first use, so building the app doesn't need a database. */
export function getPool(): Pool {
  // Kept on globalThis because development reloads would otherwise open a new pool each time.
  return (globalStore.elevatrPool ??= createPool());
}

/** Timestamps arrive as ISO strings, the same as they look in API responses. */
const isoTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === types.builtins.TIMESTAMPTZ
      ? (value: string) => new Date(value).toISOString()
      : types.getTypeParser(oid, format as "text")) as typeof types.getTypeParser
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
export type Sql = <T = Row>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T[]>;

const run = (client: () => Pool | PoolClient): Sql => async <T,>(strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.reduce((query, part, index) => `${query}$${index}${part}`);
  const { rows } = await client().query({ text, values: values.map((value) => value ?? null), types: isoTypes });
  return rows as T[];
};

export const sql: Sql = run(getPool);

/** Runs everything in `work` or nothing. */
export async function transaction<T>(work: (tx: Sql) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await work(run(() => client));
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function isDuplicate(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}
