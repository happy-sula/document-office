import { api, contentDisposition } from "@/server/http";
import { downloadFile } from "@/server/google/drive";
import { toPdf } from "@/server/pdf";

/** Download (or view as PDF) a Drive file through the server — no public links are created. */
export const GET = api(async (req, { params }) => {
  const asPdf = req.nextUrl.searchParams.get("pdf") === "1";
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  let f = await downloadFile(params.fileId, { exportAs: asPdf ? "pdf" : "office" });
  if (asPdf && f.mime !== "application/pdf") {
    const ext = (/\.([a-z0-9]{2,5})$/i.exec(f.name)?.[1] || "").toLowerCase();
    if (["xlsx", "xlsm", "xls", "docx", "doc", "odt", "ods"].includes(ext)) {
      f = { data: await toPdf(f.data, ext), name: f.name.replace(/\.[^.]+$/, ".pdf"), mime: "application/pdf" };
    }
  }
  return new Response(new Uint8Array(f.data), {
    headers: { "Content-Type": f.mime, "Content-Disposition": contentDisposition(f.name, inline && f.mime === "application/pdf"), "Cache-Control": "private, no-store" },
  });
});
