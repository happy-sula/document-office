import { api, bad } from "@/server/http";
import { q } from "@/server/db";
import { searchFiles } from "@/server/google/drive";

/** Search: indexed files first (fast, by name/number/company/date), live Drive search as fallback. */
export const GET = api(async (req) => {
  const sp = req.nextUrl.searchParams;
  const text = (sp.get("q") || "").trim();
  const live = sp.get("live") === "1";
  if (!text && !sp.get("company_id")) throw bad("Введите запрос");
  if (live) {
    const r = await searchFiles({ name: text }, 100);
    return { source: "drive", files: r.map((f) => ({ id: f.id, name: f.name, mime: f.mimeType, modified: f.modifiedTime, link: f.webViewLink })) };
  }
  const p: unknown[] = [`%${text}%`];
  let where = "NOT f.trashed AND NOT f.is_folder AND (f.name ILIKE $1 OR f.path ILIKE $1)";
  if (sp.get("company_id")) {
    p.push(sp.get("company_id"));
    where += ` AND f.company_id=$${p.length}`;
  }
  const rows = await q(
    `SELECT f.drive_id AS id, f.name, f.mime, f.modified_time AS modified, f.web_link AS link, f.path, f.document_id, c.short_name AS company
     FROM drive_files f LEFT JOIN companies c ON c.id=f.company_id WHERE ${where} ORDER BY f.modified_time DESC NULLS LAST LIMIT 200`,
    p,
  );
  return { source: "index", files: rows };
});
