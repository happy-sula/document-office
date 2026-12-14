import { gzipSync } from "node:zlib";
import { api, contentDisposition } from "@/server/http";
import { ensureMigrated, pool } from "@/server/db";
import { audit } from "@/server/audit";
import { exportBackup } from "@/server/backup";

/**
 * Full backup of all business data as .json.gz. ?files=1 adds file bytes (documents, templates, logos, receipts).
 * Serverless hosting limits a response to ~6 MB: for a complete copy with files use scripts/backup.mjs
 * (or the scheduled GitHub Actions backup), which have no such limit.
 */
export const GET = api(async (req, { user }) => {
  const withFiles = req.nextUrl.searchParams.get("files") === "1";
  await ensureMigrated();
  const b = await exportBackup(pool(), { files: withFiles });
  await audit(user.id, "backup.export", "system", "", { files: withFiles, counts: b.counts });
  const name = `business-office-backup-${new Date().toISOString().slice(0, 10)}${withFiles ? "-full" : ""}.json.gz`;
  return new Response(new Uint8Array(gzipSync(JSON.stringify(b))), {
    headers: { "Content-Type": "application/gzip", "Content-Disposition": contentDisposition(name) },
  });
});
