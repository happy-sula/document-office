import { api, bad } from "@/server/http";
import { inspectSpreadsheet } from "@/server/google/sheets";
import { searchFiles, GSHEET_MIME } from "@/server/google/drive";

export const GET = api(async (req) => {
  const id = req.nextUrl.searchParams.get("id");
  if (id) return inspectSpreadsheet(id);
  const name = req.nextUrl.searchParams.get("q") || "Реестр";
  if (!name) throw bad("Нет запроса");
  const r = await searchFiles({ name, mimeType: GSHEET_MIME }, 30);
  return r.map((f) => ({ id: f.id, name: f.name, link: f.webViewLink, modified: f.modifiedTime }));
});
