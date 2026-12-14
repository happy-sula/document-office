import JSZip from "jszip";
import { Readable } from "node:stream";
import { drive as gdrive } from "@googleapis/drive";
import { authedClient } from "./oauth";
import { GDOC_MIME, GSHEET_MIME } from "./drive";
import { HttpError } from "../http";

/**
 * Office -> PDF/DOCX/XLSX conversion through the connected Google account (used when the server has no LibreOffice,
 * e.g. on free serverless hosting). A temporary Google file is created in "My Drive", exported, and deleted
 * permanently right away. It is the app's own temporary file: the user's documents are never touched.
 */

export type PdfOptions = { fitWidth?: boolean; onePage?: boolean; orientation?: "portrait" | "landscape" | "auto" };

const SOURCE_MIME: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
};
const TARGET_MIME = {
  pdf: "application/pdf",
  docx: SOURCE_MIME.docx,
  xlsx: SOURCE_MIME.xlsx,
} as const;

export const TEMP_MARK = "docofficeTemp";

function isSheet(ext: string) {
  return ["xlsx", "xlsm", "xls", "ods"].includes(ext);
}

/** Orientation set in the first worksheet's page setup (landscape АВР etc.). */
export async function xlsxOrientation(buf: Buffer): Promise<"portrait" | "landscape"> {
  try {
    const zip = await JSZip.loadAsync(buf);
    const first = Object.keys(zip.files)
      .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
    if (!first) return "portrait";
    const xml = await zip.file(first)!.async("string");
    const m = xml.match(/<pageSetup[^>]*orientation="(landscape|portrait)"/);
    return m?.[1] === "landscape" ? "landscape" : "portrait";
  } catch {
    return "portrait";
  }
}

/** True when the rendered sheet asks for fit-to-one-page (fitToHeight="1"); "0" means fit width, many pages. */
export async function xlsxOnePage(buf: Buffer): Promise<boolean | null> {
  try {
    const zip = await JSZip.loadAsync(buf);
    const first = Object.keys(zip.files)
      .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
    if (!first) return null;
    const m = (await zip.file(first)!.async("string")).match(/<pageSetup[^>]*fitToHeight="(\d+)"/);
    return m ? m[1] === "1" : null;
  } catch {
    return null;
  }
}

export async function convertWithGoogle(input: Buffer, inputExt: string, target: "pdf" | "docx" | "xlsx", opts: PdfOptions = {}): Promise<Buffer> {
  try {
    return await convertInner(input, inputExt, target, opts);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const err = e as { message?: string; response?: { status?: number; data?: unknown } };
    let detail = err.message || String(e);
    const data = err.response?.data;
    if (data && !(data instanceof ArrayBuffer) && !Buffer.isBuffer(data)) detail += ` ${JSON.stringify(data).slice(0, 300)}`;
    console.error("google convert failed", detail);
    throw new HttpError(502, `Google не смог сконвертировать файл в ${target.toUpperCase()}: ${detail}`);
  }
}

async function convertInner(input: Buffer, inputExt: string, target: "pdf" | "docx" | "xlsx", opts: PdfOptions): Promise<Buffer> {
  const ext = inputExt.toLowerCase().replace(/^\./, "");
  const srcMime = SOURCE_MIME[ext];
  if (!srcMime) throw new Error(`Формат .${ext} не поддерживается для конвертации`);
  const sheet = isSheet(ext);
  const auth = await authedClient();
  const drive = gdrive({ version: "v3", auth });
  const created = await drive.files.create({
    requestBody: {
      name: "Document Office — временный файл (удаляется автоматически)",
      mimeType: sheet ? GSHEET_MIME : GDOC_MIME,
      appProperties: { [TEMP_MARK]: "1" },
    },
    media: { mimeType: srcMime, body: Readable.from(input) },
    fields: "id",
  });
  const id = created.data.id!;
  try {
    if (target === "pdf" && sheet) {
      const orientation = opts.orientation && opts.orientation !== "auto" ? opts.orientation : ext === "xlsx" || ext === "xlsm" ? await xlsxOrientation(input) : "portrait";
      // the rendered file decides (long tables are switched to multi-page by the renderer)
      const onePage = opts.onePage && (ext === "xlsx" ? (await xlsxOnePage(input)) !== false : true);
      const params = new URLSearchParams({
        format: "pdf",
        size: "A4",
        portrait: orientation === "landscape" ? "false" : "true",
        // scale: 1 = normal, 2 = fit to width, 4 = fit to page
        scale: onePage ? "4" : opts.fitWidth === false ? "1" : "2",
        gridlines: "false",
        printtitle: "false",
        sheetnames: "false",
        pagenum: "UNDEFINED",
        fzr: "false",
        top_margin: "0.4",
        bottom_margin: "0.4",
        left_margin: "0.4",
        right_margin: "0.4",
      });
      // export the first sheet (its id is not always 0 after conversion)
      const meta = await auth.request<{ sheets?: { properties?: { sheetId?: number } }[] }>({
        url: `https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=sheets.properties.sheetId`,
      });
      params.set("gid", String(meta.data.sheets?.[0]?.properties?.sheetId ?? 0));
      const res = await auth.request<ArrayBuffer>({
        url: `https://docs.google.com/spreadsheets/d/${id}/export?${params}`,
        responseType: "arraybuffer",
      });
      return Buffer.from(res.data);
    }
    const res = await drive.files.export({ fileId: id, mimeType: TARGET_MIME[target] }, { responseType: "arraybuffer" });
    return Buffer.from(res.data as ArrayBuffer);
  } finally {
    await drive.files.delete({ fileId: id }).catch(() => {});
  }
}

/** Remove temp files left behind by an interrupted conversion (only files this app marked as temporary). */
export async function cleanupTempFiles(): Promise<number> {
  const drive = gdrive({ version: "v3", auth: await authedClient() });
  const r = await drive.files.list({
    q: `appProperties has { key='${TEMP_MARK}' and value='1' } and trashed=false and createdTime < '${new Date(Date.now() - 10 * 60_000).toISOString()}'`,
    fields: "files(id)",
    pageSize: 50,
  });
  let n = 0;
  for (const f of r.data.files ?? []) {
    await drive.files.delete({ fileId: f.id! }).then(() => n++).catch(() => {});
  }
  return n;
}
