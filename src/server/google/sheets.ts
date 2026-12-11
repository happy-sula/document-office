import { sheets as gsheets } from "@googleapis/sheets";
import { q, q1 } from "../db";
import { audit } from "../audit";
import { HttpError } from "../http";
import { authedClient, getConnection, markError } from "./oauth";
import { createSpreadsheetFile, getMeta, GSHEET_MIME } from "./drive";
import { docTypeLabel, PAYMENT_LABELS, AVR_LABELS, statusLabel } from "@/lib/doctypes";
import { ruDate } from "../dates";

/** Registry columns (order used when the sheet is empty). The ID column guards against duplicates. */
export const REGISTRY_COLUMNS = [
  { key: "number", title: "Номер документа" },
  { key: "date", title: "Дата" },
  { key: "type", title: "Тип документа" },
  { key: "company", title: "Компания" },
  { key: "client", title: "Заказчик" },
  { key: "bin", title: "ИИН/БИН" },
  { key: "total", title: "Сумма" },
  { key: "status", title: "Статус" },
  { key: "payment", title: "Статус оплаты" },
  { key: "avr", title: "Статус АВР" },
  { key: "link", title: "Ссылка на файл Drive" },
  { key: "created", title: "Дата создания" },
  { key: "id", title: "ID документа (не изменять)" },
] as const;

const ALIASES: Record<string, string[]> = {
  number: ["номер", "номер документа", "№", "№ документа", "№ счёта", "№ счета"],
  date: ["дата", "дата документа"],
  type: ["тип", "тип документа"],
  company: ["компания", "ип", "организация"],
  client: ["заказчик", "клиент", "контрагент", "покупатель"],
  bin: ["иин/бин", "бин", "иин"],
  total: ["сумма", "сумма, ₸", "сумма kzt"],
  status: ["статус", "статус документа"],
  payment: ["статус оплаты", "оплата"],
  avr: ["статус авр", "авр"],
  link: ["ссылка", "ссылка на файл drive", "ссылка на оригинал", "drive"],
  created: ["дата создания", "создан"],
  id: ["id документа (не изменять)", "id документа", "id"],
};

async function sheetsApi() {
  return gsheets({ version: "v4", auth: await authedClient() });
}

function colLetter(i: number) {
  let n = i + 1;
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'`;

export async function inspectSpreadsheet(spreadsheetId: string) {
  try {
    const s = await sheetsApi();
    const meta = await s.spreadsheets.get({ spreadsheetId, fields: "properties.title,sheets.properties(title,gridProperties)" });
    const sheets = [];
    for (const sh of meta.data.sheets || []) {
      const title = sh.properties!.title!;
      const head = await s.spreadsheets.values.get({ spreadsheetId, range: `${quoteSheet(title)}!1:1` });
      sheets.push({ title, headers: (head.data.values?.[0] || []) as string[], rows: sh.properties?.gridProperties?.rowCount });
    }
    return { title: meta.data.properties?.title, sheets };
  } catch (e) {
    await markError(e);
    throw new HttpError(502, "Не удалось прочитать таблицу: " + (e as Error).message);
  }
}

function mapHeaders(headers: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  headers.forEach((h, i) => {
    const n = String(h || "").trim().toLowerCase();
    for (const [k, al] of Object.entries(ALIASES)) if (map[k] === undefined && al.includes(n)) map[k] = i;
  });
  return map;
}

/**
 * Connect an existing spreadsheet as the registry. If the chosen sheet is empty,
 * the header row is written; otherwise columns are matched by title and only
 * missing columns are appended to the right (existing data is never moved).
 */
export async function connectRegistry(spreadsheetId: string, sheetName: string, userId: string) {
  const meta = await getMeta(spreadsheetId);
  if (meta.mimeType !== GSHEET_MIME) throw new HttpError(400, "Выбранный файл не является Google Таблицей");
  const s = await sheetsApi();
  const head = await s.spreadsheets.values.get({ spreadsheetId, range: `${quoteSheet(sheetName)}!1:1` });
  const headers = (head.data.values?.[0] || []) as string[];
  let map = mapHeaders(headers);
  const missing = REGISTRY_COLUMNS.filter((c) => map[c.key] === undefined);
  if (missing.length) {
    const start = headers.length;
    await s.spreadsheets.values.update({
      spreadsheetId,
      range: `${quoteSheet(sheetName)}!${colLetter(start)}1`,
      valueInputOption: "RAW",
      requestBody: { values: [missing.map((c) => c.title)] },
    });
    map = mapHeaders([...headers, ...missing.map((c) => c.title)]);
  }
  await q("UPDATE google_connections SET registry_spreadsheet_id=$1, registry_sheet_name=$2, registry_columns=$3, updated_at=now() WHERE id=1", [spreadsheetId, sheetName, JSON.stringify(map)]);
  await audit(userId, "registry.connect", "google", spreadsheetId, { sheetName, added: missing.map((m) => m.title) });
  return { columns: map, added: missing.map((m) => m.title) };
}

/** Explicit, user-confirmed creation of a new registry spreadsheet in a chosen folder. */
export async function createRegistry(folderId: string, userId: string) {
  const f = await createSpreadsheetFile(folderId, "Реестр документов");
  const s = await sheetsApi();
  const meta = await s.spreadsheets.get({ spreadsheetId: f.id!, fields: "sheets.properties.title" });
  const sheet = meta.data.sheets?.[0]?.properties?.title || "Лист1";
  await audit(userId, "registry.create", "google", f.id!, {});
  return { id: f.id!, link: f.webViewLink, ...(await connectRegistry(f.id!, sheet, userId)) };
}

async function rowValues(docId: string) {
  const d = await q1<{
    id: string;
    number: string;
    doc_date: string;
    doc_type: string;
    company_name: string;
    client_name: string;
    client_bin: string;
    total: string;
    status: string;
    payment_status: string;
    avr_status: string;
    drive_web_link: string | null;
    created_at: string;
  }>(
    `SELECT d.id, d.number, d.doc_date, d.doc_type, co.short_name AS company_name, d.client_name, d.client_bin, d.total::text, d.status, d.payment_status, d.avr_status,
            d.drive_web_link, d.created_at FROM documents d JOIN companies co ON co.id=d.company_id WHERE d.id=$1`,
    [docId],
  );
  if (!d) throw new HttpError(404, "Документ не найден");
  const created = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" }).format(new Date(d.created_at));
  return {
    number: d.number,
    date: ruDate(d.doc_date),
    type: docTypeLabel(d.doc_type),
    company: d.company_name,
    client: d.client_name,
    bin: d.client_bin,
    total: Number(d.total),
    status: statusLabel(d.status),
    payment: PAYMENT_LABELS[d.payment_status] ?? d.payment_status,
    avr: AVR_LABELS[d.avr_status] ?? d.avr_status,
    link: d.drive_web_link || "",
    created,
    id: d.id,
  } as Record<string, string | number>;
}

/** Insert or update the registry row of a document (keyed by the ID column, so no duplicates). */
export async function upsertRegistryRow(docId: string) {
  const conn = await getConnection();
  if (!conn.registry_spreadsheet_id || !conn.registry_sheet_name) return { skipped: "Реестр не подключён" };
  const map = conn.registry_columns || {};
  if (map.id === undefined) throw new HttpError(400, "В реестре нет колонки ID документа — переподключите реестр");
  const s = await sheetsApi();
  const sheet = quoteSheet(conn.registry_sheet_name);
  const idCol = colLetter(map.id);
  const ids = await s.spreadsheets.values.get({ spreadsheetId: conn.registry_spreadsheet_id, range: `${sheet}!${idCol}:${idCol}` });
  const list = (ids.data.values || []).map((r) => String(r[0] || ""));
  const rowIdx = list.findIndex((v) => v === docId);
  const vals = await rowValues(docId);
  const width = Math.max(...Object.values(map)) + 1;
  if (rowIdx >= 0) {
    // update only our columns, leave user columns untouched
    const data = Object.entries(map).map(([k, i]) => ({ range: `${sheet}!${colLetter(i)}${rowIdx + 1}`, values: [[vals[k] ?? ""]] }));
    await s.spreadsheets.values.batchUpdate({ spreadsheetId: conn.registry_spreadsheet_id, requestBody: { valueInputOption: "USER_ENTERED", data } });
    await q("UPDATE documents SET registry_row=$2, registry_synced_at=now() WHERE id=$1", [docId, rowIdx + 1]);
    return { updated: rowIdx + 1 };
  }
  const row = new Array(width).fill("");
  for (const [k, i] of Object.entries(map)) row[i] = vals[k] ?? "";
  const r = await s.spreadsheets.values.append({
    spreadsheetId: conn.registry_spreadsheet_id,
    range: `${sheet}!A1`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [row] },
  });
  const m = /![A-Z]+(\d+)/.exec(r.data.updates?.updatedRange || "");
  await q("UPDATE documents SET registry_row=$2, registry_synced_at=now() WHERE id=$1", [docId, m ? Number(m[1]) : null]);
  return { appended: m ? Number(m[1]) : true };
}

export async function readRegistry(limit = 500) {
  const conn = await getConnection();
  if (!conn.registry_spreadsheet_id || !conn.registry_sheet_name) return null;
  const s = await sheetsApi();
  const r = await s.spreadsheets.values.get({ spreadsheetId: conn.registry_spreadsheet_id, range: `${quoteSheet(conn.registry_sheet_name)}!A1:Z${limit + 1}` });
  const values = (r.data.values || []) as string[][];
  return { spreadsheetId: conn.registry_spreadsheet_id, sheet: conn.registry_sheet_name, headers: values[0] || [], rows: values.slice(1) };
}

/** Push all site documents that are not yet in the registry (idempotent). */
/** Write all documents (site + imported from Drive) to the registry in a few batched requests, without duplicates. */
export async function syncRegistryAll() {
  const conn = await getConnection();
  if (!conn.registry_spreadsheet_id || !conn.registry_sheet_name) return { synced: 0, errors: ["Реестр не подключён"] };
  const map = conn.registry_columns || {};
  if (map.id === undefined) throw new HttpError(400, "В реестре нет колонки ID документа — переподключите реестр");
  const docs = await q<{ id: string }>(
    "SELECT id FROM documents WHERE status<>'draft' ORDER BY company_id, doc_type, doc_date NULLS LAST, number_int NULLS LAST, created_at",
  );
  const s = await sheetsApi();
  const sheet = quoteSheet(conn.registry_sheet_name);
  const idCol = colLetter(map.id);
  const ids = await s.spreadsheets.values.get({ spreadsheetId: conn.registry_spreadsheet_id, range: `${sheet}!${idCol}:${idCol}` });
  const rowOf = new Map((ids.data.values || []).map((r, i) => [String(r[0] || ""), i + 1]));
  const width = Math.max(...Object.values(map)) + 1;
  const updates: { range: string; values: string[][] }[] = [];
  const appends: { id: string; row: string[] }[] = [];
  const errors: string[] = [];
  for (const d of docs) {
    try {
      const vals = await rowValues(d.id);
      const existing = rowOf.get(d.id);
      if (existing) {
        for (const [k, i] of Object.entries(map)) updates.push({ range: `${sheet}!${colLetter(i)}${existing}`, values: [[String(vals[k] ?? "")]] });
      } else {
        const row = new Array(width).fill("");
        for (const [k, i] of Object.entries(map)) row[i] = String(vals[k] ?? "");
        appends.push({ id: d.id, row });
      }
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  for (let i = 0; i < updates.length; i += 2000) {
    await s.spreadsheets.values.batchUpdate({ spreadsheetId: conn.registry_spreadsheet_id, requestBody: { valueInputOption: "USER_ENTERED", data: updates.slice(i, i + 2000) } });
  }
  if (appends.length) {
    const r = await s.spreadsheets.values.append({
      spreadsheetId: conn.registry_spreadsheet_id,
      range: `${sheet}!A1`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: appends.map((a) => a.row) },
    });
    const m = /![A-Z]+(\d+)/.exec(r.data.updates?.updatedRange || "");
    const first = m ? Number(m[1]) : null;
    for (let i = 0; i < appends.length; i++) {
      await q("UPDATE documents SET registry_row=$2, registry_synced_at=now() WHERE id=$1", [appends[i].id, first ? first + i : null]);
    }
  }
  return { synced: docs.length - errors.length, appended: appends.length, updated: rowOf.size ? docs.length - appends.length : 0, errors: errors.slice(0, 5) };
}
