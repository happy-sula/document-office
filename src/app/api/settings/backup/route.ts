import { gzipSync } from "node:zlib";
import { api, contentDisposition } from "@/server/http";
import { ensureMigrated, pool } from "@/server/db";
import { audit } from "@/server/audit";
import { exportBackup } from "@/server/backup";

/**
 * Backup of all data as .json.gz: companies, requisites, clients, templates (metadata + mapping), documents,
 * versions, history, payments, users (password hashes only), settings, Drive index, journal.
 * File bytes are NOT inside this response (hosting limits a response to ~6 MB): the "full copy" button in Settings
 * downloads every file separately through /api/files/<id> and packs everything into one ZIP in the browser.
 * Never included: sessions, Google access/refresh tokens, OAuth states, encryption keys.
 */
export const GET = api(async (_req, { user }) => {
  await ensureMigrated();
  const b = await exportBackup(pool(), { files: false });
  await audit(user.id, "backup.export", "system", "", { counts: b.counts });
  const name = `document-office-backup-${new Date().toISOString().slice(0, 10)}.json.gz`;
  return new Response(new Uint8Array(gzipSync(JSON.stringify(b))), {
    headers: { "Content-Type": "application/gzip", "Content-Disposition": contentDisposition(name), "Cache-Control": "no-store" },
  });
});

/** The browser reports that a full (ZIP) copy was assembled — recorded in the journal. */
export const POST = api(async (req, { user }) => {
  const b = (await req.json().catch(() => ({}))) as { files?: number; bytes?: number; failed?: number };
  await audit(user.id, "backup.export_full", "system", "", { files: Number(b.files) || 0, bytes: Number(b.bytes) || 0, failed: Number(b.failed) || 0 });
  return { ok: true };
});
