import { api, HttpError } from "@/server/http";
import { ensurePdf } from "@/server/documents";

/** Create the missing PDF of the current version (e.g. after Google was connected). */
export const POST = api(async (_req, { params }) => {
  const r = await ensurePdf(params.id);
  if (!r.ok) throw new HttpError(409, r.error || "Не удалось создать PDF");
  return r;
});
