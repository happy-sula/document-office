import { api, contentDisposition, HttpError } from "@/server/http";
import { q } from "@/server/db";
import { audit } from "@/server/audit";

/** JSON backup of all business data (tokens and password hashes are excluded). Files stay in DATA_DIR and Google Drive. */
export const GET = api(async (_req, { user }) => {
  if (user.role !== "admin") throw new HttpError(403, "Только для администратора");
  const tables = ["companies", "clients", "number_sequences", "templates", "template_versions", "documents", "document_versions", "document_events", "files", "drive_files"];
  const dump: Record<string, unknown[]> = {};
  for (const t of tables) dump[t] = await q(`SELECT * FROM ${t}`);
  await audit(user.id, "backup.export", "system", "");
  const name = `document-office-backup-${new Date().toISOString().slice(0, 10)}.json`;
  return new Response(JSON.stringify({ version: 1, created_at: new Date().toISOString(), data: dump }, null, 1), {
    headers: { "Content-Type": "application/json", "Content-Disposition": contentDisposition(name) },
  });
});
