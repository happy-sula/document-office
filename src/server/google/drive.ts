import { drive as gdrive, type drive_v3 } from "@googleapis/drive";
import { Readable } from "node:stream";
import { authedClient, markError } from "./oauth";
import { HttpError } from "../http";

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const GSHEET_MIME = "application/vnd.google-apps.spreadsheet";
export const GDOC_MIME = "application/vnd.google-apps.document";
const FIELDS = "id,name,mimeType,parents,md5Checksum,size,modifiedTime,createdTime,webViewLink,trashed,capabilities(canEdit,canAddChildren)";

export type DFile = drive_v3.Schema$File;

export async function driveApi() {
  const auth = await authedClient();
  return gdrive({ version: "v3", auth });
}

async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const revoked = await markError(e);
    if (revoked) throw new HttpError(401, "Доступ к Google Drive отозван или истёк. Переподключите Google Drive.");
    const status = (e as { code?: number; status?: number }).code || (e as { status?: number }).status;
    if (status === 404) throw new HttpError(404, "Файл или папка Google Drive не найдены");
    if (status === 403) throw new HttpError(403, "Google Drive отказал в доступе: " + (e as Error).message);
    throw new HttpError(502, "Ошибка Google Drive: " + (e as Error).message);
  }
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function listChildren(folderId: string, opts: { foldersOnly?: boolean } = {}): Promise<DFile[]> {
  return wrap(async () => {
    const d = await driveApi();
    const out: DFile[] = [];
    let pageToken: string | undefined;
    do {
      const r = await d.files.list({
        q: `'${esc(folderId)}' in parents and trashed=false${opts.foldersOnly ? ` and mimeType='${FOLDER_MIME}'` : ""}`,
        fields: `nextPageToken, files(${FIELDS})`,
        pageSize: 1000,
        pageToken,
        orderBy: "folder,name",
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      out.push(...(r.data.files || []));
      pageToken = r.data.nextPageToken || undefined;
    } while (pageToken);
    return out;
  });
}

/** List children of many folders with few API calls (OR-ed parents, batches of 30). */
export async function listChildrenOfMany(folderIds: string[]): Promise<DFile[]> {
  const out: DFile[] = [];
  for (let i = 0; i < folderIds.length; i += 30) {
    const batch = folderIds.slice(i, i + 30);
    await wrap(async () => {
      const d = await driveApi();
      let pageToken: string | undefined;
      do {
        const r = await d.files.list({
          q: `(${batch.map((id) => `'${esc(id)}' in parents`).join(" or ")}) and trashed=false`,
          fields: `nextPageToken, files(${FIELDS})`,
          pageSize: 1000,
          pageToken,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        });
        out.push(...(r.data.files || []));
        pageToken = r.data.nextPageToken || undefined;
      } while (pageToken);
    });
  }
  return out;
}

export async function getMeta(fileId: string): Promise<DFile> {
  return wrap(async () => {
    const d = await driveApi();
    const r = await d.files.get({ fileId, fields: FIELDS, supportsAllDrives: true });
    return r.data;
  });
}

export async function searchFiles(query: { name?: string; fullText?: string; mimeType?: string; parentId?: string; folderOnly?: boolean }, limit = 100) {
  const parts = ["trashed=false"];
  if (query.name) parts.push(`name contains '${esc(query.name)}'`);
  if (query.fullText) parts.push(`fullText contains '${esc(query.fullText)}'`);
  if (query.mimeType) parts.push(`mimeType='${esc(query.mimeType)}'`);
  if (query.folderOnly) parts.push(`mimeType='${FOLDER_MIME}'`);
  if (query.parentId) parts.push(`'${esc(query.parentId)}' in parents`);
  return wrap(async () => {
    const d = await driveApi();
    const r = await d.files.list({ q: parts.join(" and "), fields: `files(${FIELDS})`, pageSize: Math.min(limit, 1000), orderBy: "modifiedTime desc", supportsAllDrives: true, includeItemsFromAllDrives: true });
    return r.data.files || [];
  });
}

/** Download content; Google-native files are exported (Sheets->xlsx, Docs->docx, or pdf). */
export async function downloadFile(fileId: string, opts: { exportAs?: "pdf" | "office" } = {}): Promise<{ data: Buffer; name: string; mime: string }> {
  return wrap(async () => {
    const d = await driveApi();
    const meta = (await d.files.get({ fileId, fields: "id,name,mimeType", supportsAllDrives: true })).data;
    const mime = meta.mimeType || "application/octet-stream";
    if (mime.startsWith("application/vnd.google-apps.")) {
      let exportMime = "application/pdf";
      let ext = "pdf";
      if (opts.exportAs !== "pdf") {
        if (mime === GSHEET_MIME) {
          exportMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
          ext = "xlsx";
        } else if (mime === GDOC_MIME) {
          exportMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
          ext = "docx";
        }
      }
      const r = await d.files.export({ fileId, mimeType: exportMime }, { responseType: "arraybuffer" });
      return { data: Buffer.from(r.data as ArrayBuffer), name: `${meta.name}.${ext}`, mime: exportMime };
    }
    const r = await d.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
    return { data: Buffer.from(r.data as ArrayBuffer), name: meta.name || "file", mime };
  });
}

export async function uploadFile(parentId: string, name: string, mime: string, data: Buffer, appProps: Record<string, string> = {}): Promise<DFile> {
  return wrap(async () => {
    const d = await driveApi();
    const r = await d.files.create({
      requestBody: { name, parents: [parentId], mimeType: mime, appProperties: appProps },
      media: { mimeType: mime, body: Readable.from(data) },
      fields: FIELDS,
      supportsAllDrives: true,
    });
    return r.data;
  });
}

/** Upload new content as a new revision of the same Drive file, keeping the old revision. */
export async function updateFileContent(fileId: string, mime: string, data: Buffer): Promise<DFile> {
  return wrap(async () => {
    const d = await driveApi();
    const r = await d.files.update({
      fileId,
      keepRevisionForever: true,
      media: { mimeType: mime, body: Readable.from(data) },
      fields: FIELDS,
      supportsAllDrives: true,
    });
    return r.data;
  });
}

export async function createFolder(parentId: string, name: string): Promise<DFile> {
  return wrap(async () => {
    const d = await driveApi();
    // never create a duplicate: re-check right before creating
    const existing = await d.files.list({
      q: `'${esc(parentId)}' in parents and name='${esc(name)}' and mimeType='${FOLDER_MIME}' and trashed=false`,
      fields: `files(${FIELDS})`,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    if (existing.data.files?.length) return existing.data.files[0];
    const r = await d.files.create({ requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] }, fields: FIELDS, supportsAllDrives: true });
    return r.data;
  });
}

export async function createSpreadsheetFile(parentId: string, name: string): Promise<DFile> {
  return wrap(async () => {
    const d = await driveApi();
    const r = await d.files.create({ requestBody: { name, mimeType: GSHEET_MIME, parents: [parentId] }, fields: FIELDS, supportsAllDrives: true });
    return r.data;
  });
}
