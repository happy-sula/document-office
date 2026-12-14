/**
 * Full backup / restore of the whole system (database + file bytes kept in the database).
 * Restore is ADDITIVE: rows that already exist are never overwritten or deleted (ON CONFLICT DO NOTHING),
 * so restoring into the working database can only bring back missing records.
 */
import type { Pool, PoolClient } from "pg";

export const BACKUP_FORMAT = "business-office-backup"; // format id kept for compatibility with existing copies
export const BACKUP_VERSION = 2;

// Order matters: parents before children.
export const BACKUP_TABLES = [
  "users",
  "files",
  "companies",
  "clients",
  "businesses",
  "number_sequences",
  "templates",
  "template_versions",
  "orders",
  "documents",
  "document_versions",
  "document_events",
  "order_events",
  "order_adjustments",
  "order_expenses",
  "payments",
  "esf_records",
  "esf_events",
  "drive_files",
  "audit_log",
  "app_settings",
  "modules",
  "google_connections",
] as const;

/** Columns never written to a backup (secrets that cannot be used elsewhere anyway). */
const EXCLUDE: Record<string, string[]> = {
  google_connections: ["refresh_token_enc", "access_token_enc", "access_expires_at"],
};

export type Backup = {
  format: typeof BACKUP_FORMAT;
  version: number;
  created_at: string;
  files_included: boolean;
  counts: Record<string, number>;
  tables: Record<string, Record<string, unknown>[]>;
};

type Db = Pool | PoolClient;

async function columnTypes(db: Db, table: string) {
  const r = await db.query<{ column_name: string; data_type: string }>(
    "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",
    [table],
  );
  return new Map(r.rows.map((x) => [x.column_name, x.data_type]));
}

export async function exportBackup(db: Db, opts: { files: boolean }): Promise<Backup> {
  const tables: Backup["tables"] = {};
  const counts: Record<string, number> = {};
  for (const t of BACKUP_TABLES) {
    const types = await columnTypes(db, t);
    if (!types.size) continue;
    const cols = [...types.keys()].filter((c) => !(EXCLUDE[t] || []).includes(c) && !(t === "files" && c === "data"));
    const sel = cols.map((c) => `"${c}"`);
    if (t === "files" && opts.files) sel.push(`encode(data,'base64') AS data_base64`);
    const order = types.has("created_at") ? "ORDER BY created_at" : types.has("id") ? "ORDER BY id" : "";
    const r = await db.query(`SELECT ${sel.join(",")} FROM ${t} ${order}`);
    tables[t] = r.rows;
    counts[t] = r.rowCount ?? r.rows.length;
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, created_at: new Date().toISOString(), files_included: opts.files, counts, tables };
}

export function validateBackup(b: unknown): asserts b is Backup {
  const x = b as Backup;
  if (!x || typeof x !== "object") throw new Error("Файл не является резервной копией");
  // version 1 = the old JSON export of the site ({version:1, data:{...}})
  const legacy = x as unknown as { version?: number; data?: Record<string, unknown[]> };
  if (legacy.version === 1 && legacy.data && !x.tables) {
    (x as Backup).tables = legacy.data as Backup["tables"];
    (x as Backup).format = BACKUP_FORMAT;
    return;
  }
  if (x.format !== BACKUP_FORMAT || !x.tables || typeof x.tables !== "object") throw new Error("Неизвестный формат резервной копии");
}

/**
 * Additive restore. With dryRun the transaction is rolled back and only the counts are returned.
 * Returns per table: rows in backup, inserted, already present (skipped).
 */
export async function restoreBackup(db: PoolClient, backup: Backup, opts: { dryRun: boolean }) {
  validateBackup(backup);
  const report: Record<string, { in_backup: number; inserted: number; skipped: number }> = {};
  await db.query("BEGIN");
  try {
    const deferred: { table: string; id: unknown; col: string; value: unknown }[] = [];
    for (const t of BACKUP_TABLES) {
      const rows = backup.tables[t];
      if (!rows?.length) continue;
      const types = await columnTypes(db, t);
      if (!types.size) continue;
      let inserted = 0;
      const prepared: Record<string, unknown>[] = [];
      for (const raw of rows) {
        const row: Record<string, unknown> = { ...raw };
        if (t === "files") {
          if (typeof row.data_base64 === "string") row.data = Buffer.from(row.data_base64, "base64");
          delete row.data_base64;
        }
        // self references are restored in a second pass
        for (const col of t === "documents" ? ["basis_document_id"] : t === "drive_files" ? ["document_id"] : []) {
          if (row[col]) deferred.push({ table: t, id: t === "drive_files" ? row.drive_id : row.id, col, value: row[col] });
          row[col] = null;
        }
        if (t === "businesses") {
          // a fresh database may have its own seed rows with other ids: adopt the backup's id
          await db.query(
            "UPDATE businesses SET id=$1 WHERE (code=$2 OR name=$3) AND id<>$1 AND NOT EXISTS (SELECT 1 FROM businesses WHERE id=$1)",
            [row.id, row.code, row.name],
          ).catch(() => {});
        }
        prepared.push(row);
      }
      // rows are inserted in batches (fast enough for the 10 s limit of serverless hosting)
      const cols = [...new Set(prepared.flatMap((r) => Object.keys(r)))].filter((c) => types.has(c));
      const toVal = (row: Record<string, unknown>, c: string) => {
        const v = row[c];
        const ty = types.get(c);
        if (v === undefined) return null;
        if (v !== null && (ty === "jsonb" || ty === "json")) return JSON.stringify(v);
        if (v && ty === "bytea" && !Buffer.isBuffer(v) && typeof v === "object" && (v as { type?: string }).type === "Buffer") return Buffer.from((v as { data: number[] }).data);
        return v;
      };
      let batch: Record<string, unknown>[] = [];
      let batchBytes = 0;
      const flush = async () => {
        if (!batch.length) return;
        const vals: unknown[] = [];
        const tuples = batch.map((row) => `(${cols.map((c) => (vals.push(toVal(row, c)), `$${vals.length}`)).join(",")})`);
        const r = await db.query(`INSERT INTO ${t} (${cols.map((c) => `"${c}"`).join(",")}) VALUES ${tuples.join(",")} ON CONFLICT DO NOTHING`, vals);
        inserted += r.rowCount ?? 0;
        batch = [];
        batchBytes = 0;
      };
      for (const row of prepared) {
        batch.push(row);
        batchBytes += Buffer.isBuffer(row.data) ? row.data.length : 500;
        if (batch.length >= 200 || batch.length * cols.length > 30000 || batchBytes > 4_000_000) await flush();
      }
      await flush();
      report[t] = { in_backup: rows.length, inserted, skipped: rows.length - inserted };
    }
    for (const d of deferred) {
      const key = d.table === "drive_files" ? "drive_id" : "id";
      await db.query(`UPDATE ${d.table} SET ${d.col}=$2 WHERE ${key}=$1 AND ${d.col} IS NULL AND EXISTS (SELECT 1 FROM documents WHERE id=$2)`, [d.id, d.value]);
    }
    // bigserial counters must continue after restored ids
    for (const t of ["document_events", "order_events", "esf_events", "audit_log", "login_attempts"]) {
      if (!(await columnTypes(db, t)).size) continue;
      await db.query(`SELECT setval(pg_get_serial_sequence('${t}','id'), greatest((SELECT coalesce(max(id),0) FROM ${t}),1))`);
    }
    await db.query(opts.dryRun ? "ROLLBACK" : "COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  }
  return report;
}

/** Read-only consistency checks. */
export async function integrityCheck(db: Db) {
  const checks: { id: string; title: string; ok: boolean; count: number; sample: unknown[] }[] = [];
  const run = async (id: string, title: string, sql: string) => {
    const r = await db.query(sql);
    checks.push({ id, title, ok: r.rows.length === 0, count: r.rows.length, sample: r.rows.slice(0, 10) });
  };
  await run(
    "paid_amount",
    "Сумма оплат документа совпадает с зарегистрированными платежами",
    `SELECT d.id, d.number, d.paid_amount::text, coalesce(s.v,0)::text AS payments FROM documents d
     LEFT JOIN (SELECT document_id, sum(CASE WHEN kind='incoming' THEN amount ELSE -amount END) v FROM payments WHERE cancelled_at IS NULL GROUP BY document_id) s ON s.document_id=d.id
     WHERE d.paid_amount <> coalesce(s.v,0) LIMIT 100`,
  );
  await run(
    "payment_company",
    "Платёж зачислен той же компании, что выписала документ",
    "SELECT p.id, p.company_id, d.company_id AS doc_company FROM payments p JOIN documents d ON d.id=p.document_id WHERE p.company_id<>d.company_id LIMIT 100",
  );
  await run(
    "dup_numbers",
    "Нет повторяющихся номеров (компания + тип + год)",
    `SELECT company_id, doc_type, doc_year, number, count(*)::int n FROM documents WHERE number<>'' AND status<>'cancelled'
     GROUP BY 1,2,3,4 HAVING count(*)>1 AND bool_or(source='site') LIMIT 100`,
  );
  await run(
    "missing_source",
    "У сформированных документов сайта есть исходный файл",
    "SELECT id, number, doc_type FROM documents WHERE source='site' AND status NOT IN ('draft') AND source_file_id IS NULL LIMIT 100",
  );
  await run("file_bytes", "У каждого файла есть содержимое", "SELECT id, original_name FROM files WHERE data IS NULL AND storage_key IS NULL LIMIT 100");
  await run(
    "file_hash",
    "Содержимое файлов не повреждено (SHA-256)",
    "SELECT id, original_name FROM files WHERE data IS NOT NULL AND encode(sha256(data),'hex')<>sha256 LIMIT 100",
  );
  await run(
    "sequence_behind",
    "Счётчики нумерации не отстают от выданных номеров",
    `SELECT s.company_id, s.doc_type, s.next_number, max(d.number_int) AS max_used FROM number_sequences s
     JOIN documents d ON d.company_id=s.company_id AND d.doc_type=s.doc_type AND d.source='site' AND d.number_int IS NOT NULL
       AND (NOT s.yearly_reset OR d.doc_year=s.current_year) AND s.shared_with IS NULL
     GROUP BY s.id HAVING max(d.number_int) >= s.next_number LIMIT 100`,
  );
  return { ok: checks.every((c) => c.ok), checked_at: new Date().toISOString(), checks };
}

/**
 * Restore the bytes of one file from a full backup. Never overwrites existing content: inserts a missing file,
 * or fills a file row that exists without content. The SHA-256 must match the backup's record.
 */
export async function restoreFile(db: Db, meta: { id: string; original_name: string; mime: string; sha256: string; created_at?: string }, data: Buffer) {
  const crypto = await import("node:crypto");
  const hash = crypto.createHash("sha256").update(data).digest("hex");
  if (hash !== meta.sha256) throw new Error(`Файл «${meta.original_name}» повреждён: контрольная сумма не совпадает`);
  const r = await db.query(
    `INSERT INTO files(id, storage_key, original_name, mime, size, sha256, data, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,coalesce($8::timestamptz, now()))
     ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data WHERE files.data IS NULL AND files.sha256=EXCLUDED.sha256`,
    [meta.id, null, meta.original_name, meta.mime, data.length, hash, data, meta.created_at ?? null],
  );
  return { restored: (r.rowCount ?? 0) > 0 };
}
