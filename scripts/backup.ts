/**
 * Full backup / restore from the command line (no size limits of the hosting).
 *
 *   DATABASE_URL=... npx tsx scripts/backup.ts export [folder]          → folder/business-office-YYYY-MM-DD-HHMM.json.gz (with files)
 *   DATABASE_URL=... npx tsx scripts/backup.ts export [folder] --no-files
 *   DATABASE_URL=... npx tsx scripts/backup.ts restore file.json.gz     → dry run: shows what would be added
 *   DATABASE_URL=... npx tsx scripts/backup.ts restore file.json.gz --apply
 *   DATABASE_URL=... npx tsx scripts/backup.ts check                    → integrity check
 *
 * Restore only ADDS missing rows; existing rows are never changed or deleted.
 * Before restoring into a NEW empty database start the site once (or run `migrate`) so the tables exist.
 */
import fs from "node:fs";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { Pool } from "pg";
import { exportBackup, integrityCheck, restoreBackup, validateBackup } from "../src/server/backup";
import { MIGRATIONS } from "../src/server/migrations.generated";

async function main() {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Задайте DATABASE_URL");
  const pool = new Pool({ connectionString: url, max: 2 });
  try {
    if (cmd === "export") {
      const dir = arg && !arg.startsWith("--") ? arg : "./backups";
      const withFiles = !process.argv.includes("--no-files");
      fs.mkdirSync(dir, { recursive: true });
      const b = await exportBackup(pool, { files: withFiles });
      const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
      const file = path.join(dir, `business-office-${stamp}${withFiles ? "" : "-nofiles"}.json.gz`);
      fs.writeFileSync(file, gzipSync(JSON.stringify(b)));
      console.log(`Готово: ${file} (${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} МБ)`);
      console.log(Object.entries(b.counts).map(([t, n]) => `  ${t}: ${n}`).join("\n"));
    } else if (cmd === "restore") {
      if (!arg) throw new Error("Укажите файл копии");
      let buf = fs.readFileSync(arg);
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
      const b = JSON.parse(buf.toString("utf8"));
      validateBackup(b);
      const apply = rest.includes("--apply") || process.argv.includes("--apply");
      const c = await pool.connect();
      try {
        const r = await restoreBackup(c, b, { dryRun: !apply });
        console.log(apply ? "Восстановлено:" : "Проверка (ничего не изменено). Для записи добавьте --apply");
        for (const [t, x] of Object.entries(r)) console.log(`  ${t}: в копии ${x.in_backup}, ${apply ? "добавлено" : "будет добавлено"} ${x.inserted}, уже есть ${x.skipped}`);
      } finally {
        c.release();
      }
    } else if (cmd === "migrate") {
      await pool.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
      for (const m of MIGRATIONS) {
        const done = await pool.query("SELECT 1 FROM schema_migrations WHERE name=$1", [m.name]);
        if (done.rowCount) continue;
        await pool.query("BEGIN");
        await pool.query(m.sql);
        await pool.query("INSERT INTO schema_migrations(name) VALUES ($1)", [m.name]);
        await pool.query("COMMIT");
        console.log("применена", m.name);
      }
    } else if (cmd === "check") {
      const r = await integrityCheck(pool);
      for (const ch of r.checks) console.log(`${ch.ok ? "OK " : "!! "} ${ch.title}${ch.ok ? "" : ` — ${ch.count}`}`);
      if (!r.ok) process.exitCode = 2;
    } else {
      console.log("Команды: export [папка] [--no-files] | restore файл [--apply] | migrate | check");
    }
  } finally {
    await pool.end();
  }
}
main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
