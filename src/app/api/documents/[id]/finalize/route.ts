import { api } from "@/server/http";
import { finalizeDocument } from "@/server/documents";
import { pushDocument } from "@/server/google/sync";

/** Generate the document, then save it to Google Drive and the registry (if connected). */
export const POST = api(async (req, { params, user }) => {
  const r = await finalizeDocument(params.id, user.id);
  const skipDrive = req.nextUrl.searchParams.get("drive") === "0";
  const drive = skipDrive ? { status: "skipped" } : await pushDocument(params.id, user.id);
  return { ...r, drive };
});
