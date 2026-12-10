import { api, contentDisposition } from "@/server/http";
import { downloadFile } from "@/server/google/drive";

/** Download (or view as PDF) a Drive file through the server — no public links are created. */
export const GET = api(async (req, { params }) => {
  const asPdf = req.nextUrl.searchParams.get("pdf") === "1";
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const f = await downloadFile(params.fileId, { exportAs: asPdf ? "pdf" : "office" });
  return new Response(new Uint8Array(f.data), {
    headers: { "Content-Type": f.mime, "Content-Disposition": contentDisposition(f.name, inline && f.mime === "application/pdf"), "Cache-Control": "private, no-store" },
  });
});
