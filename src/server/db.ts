import { Pool, type PoolClient, type QueryResultRow } from "pg";
import fs from "node:fs";
import path from "node:path";
import { env } from "./env";

const g = globalThis as unknown as { __pgPool?: Pool; __migrated?: Promise<void> };

export function pool(): Pool {
  if (!g.__pgPool) {
    g.__pgPool = new Pool({ connectionString: env.databaseUrl, max: 10 });
    // NUMERIC -> string (we handle money as strings/decimal), DATE -> 'YYYY-MM-DD' string
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const types = require("pg").types;
    types.setTypeParser(1082, (v: string) => v);
  }
  return g.__pgPool;
}

export type Queryable = Pool | PoolClient;

export async function q<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  client?: Queryable,
): Promise<T[]> {
  await ensureMigrated();
  const res = await (client ?? pool()).query<T>(sql, params);
  return res.rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  client?: Queryable,
): Promise<T | null> {
  const rows = await q<T>(sql, params, client);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  await ensureMigrated();
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

function migrationsDir() {
  const candidates = [path.join(process.cwd(), "db"), path.join(__dirname, "../../db")];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error("Каталог миграций db/ не найден");
}

export async function runMigrations(): Promise<string[]> {
  const p = pool();
  await p.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const dir = migrationsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set((await p.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  const done: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    const c = await p.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(424242)");
      const again = await c.query("SELECT 1 FROM schema_migrations WHERE name=$1", [f]);
      if (again.rowCount === 0) {
        await c.query(sql);
        await c.query("INSERT INTO schema_migrations(name) VALUES ($1)", [f]);
        done.push(f);
      }
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  return done;
}

export function ensureMigrated(): Promise<void> {
  if (!g.__migrated) {
    g.__migrated = runMigrations().then(() => undefined);
    g.__migrated.catch(() => {
      g.__migrated = undefined;
    });
  }
  return g.__migrated;
}
