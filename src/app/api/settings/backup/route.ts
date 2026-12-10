import { api, contentDisposition, HttpError } from "@/server/http";
import { q } from "@/server/db";
import { audit } from "@/server/audit";

/** JSON backup of all business data (tokens and password hashes are excluded). File bytes are included (base64). */
export const GET = api(async (req, { user }) => {
  const withFiles = new URL(req.url).searchParams.get("files") === "1";
  if (user.role !== "admin") throw new HttpError(403, "Только для администратора");
  const tables = ["companies", "clients", "number_sequences", "templates", "template_versions", "documents", "document_versions", "document_events", "files", "drive_files"];
  const dump: Record<string, unknown[]> = {};
  for (const t of tables) {
    // ?files=1 adds file bytes (base64); without it the backup stays small (originals are also in Google Drive)
    dump[t] = t === "files" ? await q(`SELECT id, original_name, mime, size, sha256, created_at${withFiles ? ", encode(data, 'base64') AS data_base64" : ""} FROM files`) : await q(`SELECT * FROM ${t}`);
  }
  await audit(user.id, "backup.export", "system", "");
  const name = `document-office-backup-${new Date().toISOString().slice(0, 10)}.json`;
  return new Response(JSON.stringify({ version: 1, created_at: new Date().toISOString(), data: dump }, null, 1), {
    headers: { "Content-Type": "application/json", "Content-Disposition": contentDisposition(name) },
  });
});
