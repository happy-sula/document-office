import { z } from "zod";
import { api, body } from "@/server/http";
import { downloadFile } from "@/server/google/drive";
import { createTemplate } from "@/server/templatesService";

const schema = z.object({ file_id: z.string().min(5), name: z.string().min(1).max(200), doc_type: z.string(), company_id: z.string().uuid().nullable() });

/** Import a template from Drive (Google Sheets/Docs are exported to XLSX/DOCX; the original stays untouched). */
export const POST = api(async (req, { user }) => {
  const d = schema.parse(await body(req));
  const f = await downloadFile(d.file_id, { exportAs: "office" });
  return createTemplate({ buf: f.data, filename: f.name, meta: { name: d.name, doc_type: d.doc_type, company_id: d.company_id, is_default: true }, userId: user.id, sourceDriveFileId: d.file_id });
});
