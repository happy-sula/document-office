import { api } from "@/server/http";
import { ensurePdf, finalizeDocument } from "@/server/documents";
import { pushDocument } from "@/server/google/sync";

/**
 * Generate the document (number + source file), then the PDF, then (unless ?drive=0) save to Google Drive and the registry.
 * The UI passes drive=0 and calls /drive separately so each request stays short on serverless hosting.
 */
export const POST = api(async (req, { params, user }) => {
  const r = await finalizeDocument(params.id, user.id);
  const pdf = await ensurePdf(params.id);
  const skipDrive = req.nextUrl.searchParams.get("drive") === "0";
  const drive = skipDrive ? { status: "skipped" } : await pushDocument(params.id, user.id);
  return { ...r, pdf, drive };
});
