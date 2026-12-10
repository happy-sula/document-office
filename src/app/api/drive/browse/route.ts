import { api } from "@/server/http";
import { listChildren, getMeta } from "@/server/google/drive";
import { getConnection } from "@/server/google/oauth";
import { q } from "@/server/db";

export const GET = api(async (req) => {
  const c = await getConnection();
  const folder = req.nextUrl.searchParams.get("folder") || c.root_folder_id || "root";
  const [meta, files] = await Promise.all([getMeta(folder), listChildren(folder)]);
  const ids = files.map((f) => f.id);
  const links = ids.length
    ? await q<{ drive_id: string; document_id: string | null }>("SELECT drive_id, document_id FROM drive_files WHERE drive_id = ANY($1)", [ids])
    : [];
  const docMap = new Map(links.map((l) => [l.drive_id, l.document_id]));
  return {
    folder: { id: meta.id, name: meta.name, parents: meta.parents, link: meta.webViewLink },
    files: files.map((f) => ({ id: f.id, name: f.name, mime: f.mimeType, size: f.size, modified: f.modifiedTime, link: f.webViewLink, document_id: docMap.get(f.id!) ?? null })),
  };
});
