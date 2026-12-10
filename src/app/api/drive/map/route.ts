import { z } from "zod";
import { api, body } from "@/server/http";
import { getMeta, FOLDER_MIME } from "@/server/google/drive";
import { setCompanyDriveFolder } from "@/server/companies";
import { HttpError } from "@/server/http";

const schema = z.object({ company_id: z.string().uuid(), folder_id: z.string().min(5).nullable() });

export const POST = api(async (req, { user }) => {
  const d = schema.parse(await body(req));
  if (!d.folder_id) {
    await setCompanyDriveFolder(d.company_id, null, null, user.id);
    return { ok: true };
  }
  const meta = await getMeta(d.folder_id);
  if (meta.mimeType !== FOLDER_MIME) throw new HttpError(400, "Это не папка");
  await setCompanyDriveFolder(d.company_id, meta.id!, meta.name!, user.id);
  return { ok: true, folder: { id: meta.id, name: meta.name } };
});
