/**
 * Free OCR / format conversion through the connected Google account: the file is uploaded as a temporary
 * Google Doc (Google recognises text in images and scanned PDFs on conversion) or Sheet (for .xls),
 * exported as plain text / CSV and deleted permanently right away.
 */
import { Readable } from "node:stream";
import { drive as gdrive } from "@googleapis/drive";
import { authedClient, getConnection } from "./oauth";
import { GDOC_MIME, GSHEET_MIME } from "./drive";
import { TEMP_MARK } from "./convert";
import { HttpError } from "../http";

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  xls: "application/vnd.ms-excel",
  doc: "application/msword",
  odt: "application/vnd.oasis.opendocument.text",
  rtf: "application/rtf",
};

export async function googleConnected() {
  try {
    const c = await getConnection();
    return c.status === "connected";
  } catch {
    return false;
  }
}

export async function ocrWithGoogle(buf: Buffer, ext: string): Promise<string> {
  const mime = MIME[ext];
  if (!mime) throw new HttpError(400, `Формат .${ext} не поддерживается для распознавания`);
  const sheet = ext === "xls";
  const drive = gdrive({ version: "v3", auth: await authedClient() });
  let id: string | undefined;
  try {
    const created = await drive.files.create({
      requestBody: { name: "Document Office — временный файл (удаляется автоматически)", mimeType: sheet ? GSHEET_MIME : GDOC_MIME, appProperties: { [TEMP_MARK]: "1" } },
      media: { mimeType: mime, body: Readable.from(buf) },
      ocrLanguage: "ru",
      fields: "id",
    });
    id = created.data.id!;
    const res = await drive.files.export({ fileId: id, mimeType: sheet ? "text/csv" : "text/plain" }, { responseType: "arraybuffer" });
    return Buffer.from(res.data as ArrayBuffer).toString("utf8").replace(/^﻿/, "");
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `Google не смог распознать файл: ${(e as Error).message || e}`);
  } finally {
    if (id) await drive.files.delete({ fileId: id }).catch(() => {});
  }
}
