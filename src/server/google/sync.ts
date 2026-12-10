import { q, q1 } from "../db";
import { ensurePdf } from "../documents";
import { cleanupTempFiles } from "./convert";
import { audit, docEvent } from "../audit";
import { HttpError } from "../http";
import { getFile } from "../storage";
import { parseRuDate, ruDate } from "../dates";
import { docTypeLabel, guessDocType } from "@/lib/doctypes";
import { getConnection } from "./oauth";
import {
  FOLDER_MIME,
  GSHEET_MIME,
  createFolder,
  downloadFile,
  getMeta,
  listChildren,
  listChildrenOfMany,
  searchFiles,
  updateFileContent,
  uploadFile,
  type DFile,
} from "./drive";
import { upsertRegistryRow } from "./sheets";
import { xlsxText } from "../templates/xlsx";
import { parseDecimal, formatScaled } from "../money";

// ---------- name helpers ----------
const KZ_MAP: Record<string, string> = { ә: "а", і: "и", ұ: "у", ү: "у", қ: "к", ғ: "г", ң: "н", ө: "о", һ: "х", ё: "е", й: "и" };
export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[әіұүқғңөһёй]/g, (ch) => KZ_MAP[ch] || ch)
    .replace(/(?<![а-яёәіңғүұқөһa-z0-9])(ип|тоо|ао|чк|оо)(?![а-яёәіңғүұқөһa-z0-9])/g, "")
    .replace(/[^a-zа-я0-9]+/g, "");
}

export function namesMatch(a: string, b: string): boolean {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  return s.length >= 4 && l.includes(s);
}

export type ParsedName = { docType: string | null; number: string | null; date: string | null; client: string | null; ext: string };

/** "Счёт на оплату №110 от 09.12.2026 - ТОО PARKETIKO.xlsx" */
export function parseDocFileName(name: string): ParsedName {
  const extM = /\.([a-z0-9]{2,5})$/i.exec(name);
  const ext = extM ? extM[1].toLowerCase() : "";
  const base = extM ? name.slice(0, -extM[0].length) : name;
  const m = /^(.*?)\s*№\s*([\w/-]+)\s*(?:от\s+(\d{1,2}\.\d{1,2}\.\d{4}))?\s*(?:[-—–]\s*(.+))?$/i.exec(base.trim());
  return {
    docType: guessDocType(base),
    number: m ? m[2] : null,
    date: m && m[3] ? parseRuDate(m[3]) : null,
    client: m && m[4] ? m[4].trim() : null,
    ext,
  };
}

/** "№110 — ТОО PARKETIKO" */
export function parseDealFolder(name: string): { number: string; client: string } | null {
  const m = /^№\s*([\w/-]+)\s*[—–-]\s*(.+)$/.exec(name.trim());
  return m ? { number: m[1], client: m[2].trim() } : null;
}

export function applyPattern(pattern: string, v: { number: string; date: string; client: string; type: string; company: string }) {
  return pattern
    .replace(/\{number\}/g, v.number)
    .replace(/\{date\}/g, ruDate(v.date))
    .replace(/\{client\}/g, v.client)
    .replace(/\{type\}/g, v.type)
    .replace(/\{company\}/g, v.company)
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const EDITABLE_EXT = ["xlsx", "xlsm", "xls", "docx", "doc", "odt", "ods"];

// ---------- discovery ----------
export async function discoverRoots() {
  const names = ["Доки доки", "Документооборот", "Бухгалтерия", "Документы"];
  const found: DFile[] = [];
  for (const n of names) {
    const r = await searchFiles({ name: n, folderOnly: true }, 20);
    for (const f of r) if (!found.some((x) => x.id === f.id)) found.push(f);
  }
  return found;
}

export async function setRoot(folderId: string, userId: string) {
  const meta = await getMeta(folderId);
  if (meta.mimeType !== FOLDER_MIME) throw new HttpError(400, "Это не папка");
  await q("UPDATE google_connections SET root_folder_id=$1, root_folder_name=$2, updated_at=now() WHERE id=1", [meta.id, meta.name]);
  await audit(userId, "google.root", "google", folderId, { name: meta.name });
  return meta;
}

/** Suggest company <-> folder mapping by name (does not save). */
export async function suggestCompanyFolders() {
  const conn = await getConnection();
  if (!conn.root_folder_id) return { folders: [], suggestions: [] };
  const folders = (await listChildren(conn.root_folder_id, { foldersOnly: true })).map((f) => ({ id: f.id!, name: f.name! }));
  const companies = await q<{ id: string; short_name: string; full_name: string; nickname: string; drive_folder_id: string | null }>(
    "SELECT id, short_name, full_name, nickname, drive_folder_id FROM companies WHERE NOT archived",
  );
  const suggestions = companies.map((c) => {
    const match = folders.find((f) => [c.short_name, c.full_name, c.nickname].filter(Boolean).some((n) => namesMatch(n, f.name)));
    return { company_id: c.id, company: c.short_name, current: c.drive_folder_id, suggested: match ?? null };
  });
  return { folders, suggestions };
}

// ---------- full sync ----------
type SyncResult = { folders: number; files: number; imported: number; linked: number; updated: number; removed: number; amounts: number; autoMapped: string[]; errors: string[]; startedAt: string; finishedAt?: string };

let running: Promise<SyncResult> | null = null;

export function syncDrive(userId: string | null): Promise<SyncResult> {
  if (running) return running; // never run two scans at once
  running = doSync(userId).finally(() => {
    running = null;
  });
  return running;
}

async function doSync(userId: string | null): Promise<SyncResult> {
  const conn = await getConnection();
  if (conn.status !== "connected") throw new HttpError(400, "Google Drive не подключён");
  if (!conn.root_folder_id) throw new HttpError(400, "Не выбрана корневая папка документооборота");
  const startedAt = new Date().toISOString();
  await cleanupTempFiles().catch(() => 0); // leftovers of interrupted PDF conversions (only this app's temp files)
  const res: SyncResult = { folders: 0, files: 0, imported: 0, linked: 0, updated: 0, removed: 0, amounts: 0, autoMapped: [], errors: [], startedAt };

  // 1) root level
  const rootChildren = await listChildren(conn.root_folder_id);
  const companies = await q<{ id: string; short_name: string; full_name: string; nickname: string; drive_folder_id: string | null }>(
    "SELECT id, short_name, full_name, nickname, drive_folder_id FROM companies WHERE NOT archived",
  );
  // auto-map companies without folder by exact-ish name (never creates folders)
  for (const c of companies.filter((c) => !c.drive_folder_id)) {
    const f = rootChildren.find((x) => x.mimeType === FOLDER_MIME && [c.short_name, c.full_name, c.nickname].filter(Boolean).some((n) => namesMatch(n, x.name!)));
    if (f && !companies.some((o) => o.drive_folder_id === f.id)) {
      await q("UPDATE companies SET drive_folder_id=$2, drive_folder_name=$3 WHERE id=$1", [c.id, f.id, f.name]);
      c.drive_folder_id = f.id!;
      res.autoMapped.push(`${c.short_name} → ${f.name}`);
    }
  }
  const companyByFolder = new Map(companies.filter((c) => c.drive_folder_id).map((c) => [c.drive_folder_id!, c]));

  const seen = new Map<string, { f: DFile; companyId: string | null; path: string }>();
  for (const f of rootChildren) seen.set(f.id!, { f, companyId: companyByFolder.get(f.id!)?.id ?? null, path: f.name! });

  // 2) BFS inside company folders (depth 3)
  let frontier = [...companyByFolder.keys()].map((id) => ({ id, companyId: companyByFolder.get(id)!.id, path: seen.get(id)?.f.name || companyByFolder.get(id)!.short_name }));
  // company folders may live outside the root
  for (const fr of frontier) {
    if (!seen.has(fr.id)) {
      try {
        const meta = await getMeta(fr.id);
        seen.set(fr.id, { f: meta, companyId: fr.companyId, path: meta.name! });
      } catch (e) {
        res.errors.push(`Папка компании недоступна: ${(e as Error).message}`);
      }
    }
  }
  for (let depth = 0; depth < 3 && frontier.length; depth++) {
    const kids = await listChildrenOfMany(frontier.map((f) => f.id));
    const parentInfo = new Map(frontier.map((f) => [f.id, f]));
    const next: typeof frontier = [];
    for (const k of kids) {
      const parent = (k.parents || []).map((p) => parentInfo.get(p)).find(Boolean);
      if (!parent) continue;
      const path = `${parent.path}/${k.name}`;
      seen.set(k.id!, { f: k, companyId: parent.companyId, path });
      if (k.mimeType === FOLDER_MIME) next.push({ id: k.id!, companyId: parent.companyId, path });
    }
    frontier = next;
  }

  // 3) upsert index in batches (one query per 500 rows: fast enough for short serverless requests)
  const rows = [...seen.values()].map(({ f, companyId, path }) => {
    const isFolder = f.mimeType === FOLDER_MIME;
    if (isFolder) res.folders++;
    else res.files++;
    return {
      drive_id: f.id,
      name: f.name,
      mime: f.mimeType,
      parent_id: f.parents?.[0] ?? null,
      company_id: companyId,
      is_folder: isFolder,
      md5: f.md5Checksum ?? null,
      size: f.size ? Number(f.size) : null,
      modified_time: f.modifiedTime ?? null,
      web_link: f.webViewLink ?? null,
      path,
      parsed: isFolder ? parseDealFolder(f.name!) ?? {} : parseDocFileName(f.name!),
    };
  });
  for (let i = 0; i < rows.length; i += 500) {
    await q(
      `INSERT INTO drive_files(drive_id, name, mime, parent_id, company_id, is_folder, md5, size, modified_time, web_link, path, parsed, trashed, last_seen_at)
       SELECT r.drive_id, r.name, r.mime, r.parent_id, r.company_id, r.is_folder, r.md5, r.size, r.modified_time, r.web_link, r.path, r.parsed, false, now()
       FROM jsonb_to_recordset($1::jsonb) AS r(drive_id text, name text, mime text, parent_id text, company_id uuid, is_folder boolean, md5 text,
         size bigint, modified_time timestamptz, web_link text, path text, parsed jsonb)
       ON CONFLICT (drive_id) DO UPDATE SET name=EXCLUDED.name, mime=EXCLUDED.mime, parent_id=EXCLUDED.parent_id, company_id=EXCLUDED.company_id,
         is_folder=EXCLUDED.is_folder, md5=EXCLUDED.md5, size=EXCLUDED.size, modified_time=EXCLUDED.modified_time, web_link=EXCLUDED.web_link,
         path=EXCLUDED.path, parsed=EXCLUDED.parsed, trashed=false, last_seen_at=now()`,
      [JSON.stringify(rows.slice(i, i + 500))],
    );
  }
  // files that disappeared from the mapped tree
  const gone = await q<{ drive_id: string }>(
    "UPDATE drive_files SET trashed=true WHERE last_seen_at < $1 AND NOT trashed AND company_id IS NOT NULL RETURNING drive_id",
    [startedAt],
  );
  res.removed = gone.length;
  if (gone.length) {
    await q(
      `UPDATE documents SET sync_status='error', sync_error='Файл не найден в Google Drive (удалён или перемещён)', updated_at=now()
       WHERE drive_file_id = ANY($1)`,
      [gone.map((g) => g.drive_id)],
    );
  }

  // 4) import documents from Drive (dedupe by Drive IDs)
  const files = [...seen.values()].filter((x) => x.companyId && x.f.mimeType !== FOLDER_MIME);
  const groups = new Map<string, { companyId: string; parent: string; parsed: ParsedName; files: DFile[] }>();
  for (const { f, companyId } of files) {
    const parsed = parseDocFileName(f.name!);
    const parentMeta = seen.get(f.parents?.[0] || "")?.f;
    const deal = parentMeta ? parseDealFolder(parentMeta.name || "") : null;
    if (!parsed.number && deal && parsed.docType) parsed.number = deal.number;
    if (!parsed.client && deal) parsed.client = deal.client;
    if (!parsed.docType || !parsed.number) continue;
    const base = f.name!.replace(/\.[a-z0-9]{2,5}$/i, "");
    const key = `${f.parents?.[0]}|${parsed.docType}|${parsed.number}|${base}`;
    const g = groups.get(key) || { companyId: companyId!, parent: f.parents?.[0] || "", parsed, files: [] };
    g.files.push(f);
    if (!g.parsed.date && parsed.date) g.parsed.date = parsed.date;
    groups.set(key, g);
  }

  for (const g of groups.values()) {
    try {
      const ids = g.files.map((f) => f.id!);
      const pdf = g.files.find((f) => f.mimeType === "application/pdf");
      const editable =
        g.files.find((f) => EDITABLE_EXT.includes(parseDocFileName(f.name!).ext)) || g.files.find((f) => f.mimeType === GSHEET_MIME || f.mimeType === "application/vnd.google-apps.document");
      const primary = editable || pdf || g.files[0];
      // already linked?
      const linked = await q1<{ id: string; source: string }>(
        `SELECT d.id, d.source FROM documents d WHERE d.drive_file_id = ANY($1) OR d.drive_pdf_file_id = ANY($1)
         UNION SELECT df.document_id, 'x' FROM drive_files df WHERE df.drive_id = ANY($1) AND df.document_id IS NOT NULL LIMIT 1`,
        [ids],
      );
      let docId = linked?.id ?? null;
      if (!docId) {
        const sameDoc = await q1<{ id: string }>(
          `SELECT id FROM documents WHERE company_id=$1 AND doc_type=$2 AND number=$3 AND ($4::date IS NULL OR doc_date=$4) AND
             ((source='drive_import' AND drive_file_id IS NULL) OR (source='site' AND drive_file_id IS NULL AND status<>'draft')) LIMIT 1`,
          [g.companyId, g.parsed.docType, g.parsed.number, g.parsed.date],
        );
        docId = sameDoc?.id ?? null;
        if (docId) res.linked++;
      }
      if (docId) {
        const cur = await q1<{ source: string; drive_file_id: string | null }>("SELECT source, drive_file_id FROM documents WHERE id=$1", [docId]);
        if (cur?.source === "drive_import") {
          await q(
            `UPDATE documents SET drive_file_id=coalesce(drive_file_id,$2), drive_pdf_file_id=coalesce($3, drive_pdf_file_id), drive_web_link=coalesce($4, drive_web_link),
               drive_pdf_web_link=coalesce($5, drive_pdf_web_link), drive_modified_time=$6, drive_folder_id=$7, last_synced_at=now(), sync_status='imported', sync_error=NULL WHERE id=$1`,
            [docId, primary.id, pdf?.id ?? null, primary.webViewLink ?? null, pdf?.webViewLink ?? null, primary.modifiedTime ?? null, g.parent],
          );
          res.updated++;
        } else if (cur && !cur.drive_file_id) {
          await q(
            `UPDATE documents SET drive_file_id=$2, drive_pdf_file_id=$3, drive_web_link=$4, drive_pdf_web_link=$5, drive_folder_id=$6, sync_status='synced', last_synced_at=now() WHERE id=$1`,
            [docId, editable?.id ?? primary.id, pdf?.id ?? null, (editable ?? primary).webViewLink ?? null, pdf?.webViewLink ?? null, g.parent],
          );
        }
      } else {
        const client = g.parsed.client || "";
        let clientId: string | null = null;
        if (client) {
          const cl = await q1<{ id: string }>("SELECT id FROM clients WHERE lower(name)=lower($1) LIMIT 1", [client]);
          clientId = cl?.id ?? (await q1<{ id: string }>("INSERT INTO clients(name, notes) VALUES ($1,'Создан при импорте из Google Drive') RETURNING id", [client]))!.id;
        }
        const date = g.parsed.date || (primary.createdTime || primary.modifiedTime || new Date().toISOString()).slice(0, 10);
        const n = /^\D*0*(\d+)/.exec(g.parsed.number!);
        const row = await q1<{ id: string }>(
          `INSERT INTO documents(company_id, client_id, doc_type, number, number_int, doc_year, doc_date, title, status, payment_status, avr_status, source, data,
              client_name, drive_file_id, drive_pdf_file_id, drive_folder_id, drive_web_link, drive_pdf_web_link, drive_modified_time, sync_status, last_synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'created','na','na','drive_import',$9,$10,$11,$12,$13,$14,$15,$16,'imported',now())
           ON CONFLICT DO NOTHING RETURNING id`,
          [
            g.companyId,
            clientId,
            g.parsed.docType,
            g.parsed.number,
            n ? Number(n[1]) : null,
            Number(date.slice(0, 4)),
            date,
            primary.name!.replace(/\.[a-z0-9]{2,5}$/i, ""),
            JSON.stringify({ client: { name: client, bin: "", address: "" }, items: [], fields: {}, imported_from: primary.name }),
            client,
            primary.id,
            pdf && pdf.id !== primary.id ? pdf.id : null,
            g.parent,
            primary.webViewLink ?? null,
            pdf?.webViewLink ?? null,
            primary.modifiedTime ?? null,
          ],
        );
        if (row) {
          docId = row.id;
          res.imported++;
          await docEvent(row.id, userId, "imported", { from: "google_drive", files: g.files.map((f) => f.name) });
        }
      }
      if (docId) await q("UPDATE drive_files SET document_id=$2 WHERE drive_id = ANY($1)", [ids, docId]);
    } catch (e) {
      res.errors.push(`${g.files[0]?.name}: ${(e as Error).message}`);
    }
  }

  // 5) best-effort amounts for imported spreadsheets (limited per run)
  const pending = await q<{ id: string; drive_file_id: string; title: string }>(
    `SELECT d.id, d.drive_file_id, d.title FROM documents d JOIN drive_files f ON f.drive_id=d.drive_file_id
     WHERE d.source='drive_import' AND d.total=0 AND coalesce((d.data->>'amount_checked')::boolean,false)=false
       AND (f.mime=$1 OR f.name ~* '\\.(xlsx|xlsm)$') ORDER BY d.doc_date DESC LIMIT 25`,
    [GSHEET_MIME],
  );
  for (const p of pending) {
    try {
      const dl = await downloadFile(p.drive_file_id);
      const rows = await xlsxText(dl.data);
      const total = findTotal(rows);
      await q(`UPDATE documents SET total=$2, data=jsonb_set(data,'{amount_checked}','true') WHERE id=$1`, [p.id, total ?? "0"]);
      if (total) res.amounts++;
    } catch (e) {
      await q(`UPDATE documents SET data=jsonb_set(data,'{amount_checked}','true') WHERE id=$1`, [p.id]);
      res.errors.push(`Сумма ${p.title}: ${(e as Error).message}`);
    }
  }

  res.finishedAt = new Date().toISOString();
  await q("UPDATE google_connections SET last_sync_at=now(), last_sync_result=$1 WHERE id=1", [JSON.stringify(res)]);
  await audit(userId, "google.sync", "google", "", { imported: res.imported, files: res.files, errors: res.errors.length });
  return res;
}

/** Find the "Итого" amount in a sheet: last numeric value on the first row containing "итого". */
export function findTotal(rows: string[][]): string | null {
  for (const r of rows) {
    if (r.some((c) => /^\s*итого/i.test(c))) {
      const nums = r.map((c) => c.trim()).filter((c) => /^-?\d+(\.\d+)?$/.test(c));
      if (nums.length) {
        const v = nums[nums.length - 1];
        return formatScaled(parseDecimal(v, 2), 2);
      }
    }
  }
  return null;
}

// ---------- placement & upload ----------
export async function resolveTarget(doc: { company_id: string; doc_type: string; number: string; doc_date: string; client_name: string }, dryRun = true) {
  const co = await q1<{
    short_name: string;
    drive_folder_id: string | null;
    drive_folder_name: string | null;
    drive_layout: string;
    deal_folder_pattern: string;
    file_name_pattern: string;
    allow_create_folders: boolean;
    type_folders: Record<string, { id: string; name: string }>;
  }>("SELECT * FROM companies WHERE id=$1", [doc.company_id]);
  if (!co?.drive_folder_id) return { ok: false as const, reason: "Для компании не выбрана папка Google Drive" };
  const vars = { number: doc.number, date: doc.doc_date, client: doc.client_name, type: docTypeLabel(doc.doc_type, "fileLabel"), company: co.short_name };
  const fileBase = applyPattern(co.file_name_pattern, vars);
  if (co.drive_layout === "type_folders") {
    const tf = co.type_folders?.[doc.doc_type];
    if (tf) return { ok: true as const, folderId: tf.id, path: `${co.drive_folder_name}/${tf.name}`, fileBase, create: null };
    return { ok: true as const, folderId: co.drive_folder_id, path: `${co.drive_folder_name}`, fileBase, create: null, note: "Папка для этого типа не назначена — файл будет сохранён в папку компании" };
  }
  if (co.drive_layout === "flat") return { ok: true as const, folderId: co.drive_folder_id, path: `${co.drive_folder_name}`, fileBase, create: null };
  // deal folders: "№110 — ТОО PARKETIKO"
  const subs = await listChildren(co.drive_folder_id, { foldersOnly: true });
  const sameNumber = subs.filter((f) => parseDealFolder(f.name!)?.number === doc.number);
  const exact = sameNumber.find((f) => namesMatch(parseDealFolder(f.name!)!.client, doc.client_name)) || (sameNumber.length === 1 && !doc.client_name ? sameNumber[0] : null);
  if (exact) return { ok: true as const, folderId: exact.id!, path: `${co.drive_folder_name}/${exact.name}`, fileBase, create: null };
  const newName = applyPattern(co.deal_folder_pattern, vars);
  if (co.allow_create_folders) {
    if (dryRun) return { ok: true as const, folderId: null, path: `${co.drive_folder_name}/${newName}`, fileBase, create: newName };
    const f = await createFolder(co.drive_folder_id, newName);
    return { ok: true as const, folderId: f.id!, path: `${co.drive_folder_name}/${f.name}`, fileBase, create: null, created: true };
  }
  return {
    ok: true as const,
    folderId: co.drive_folder_id,
    path: `${co.drive_folder_name}`,
    fileBase,
    create: null,
    note: `Папка «${newName}» не найдена, а создание папок для компании выключено — файл будет сохранён в папку компании`,
  };
}

/** Upload (or revise) a site-generated document in Drive. Never silently overwrites changed originals. */
export async function pushDocument(docId: string, userId: string | null) {
  const doc = await q1<{
    id: string;
    company_id: string;
    doc_type: string;
    number: string;
    doc_date: string;
    client_name: string;
    source: string;
    status: string;
    source_file_id: string | null;
    pdf_file_id: string | null;
    drive_file_id: string | null;
    drive_pdf_file_id: string | null;
    drive_md5: string | null;
    drive_folder_id: string | null;
  }>("SELECT * FROM documents WHERE id=$1", [docId]);
  if (!doc) throw new HttpError(404, "Документ не найден");
  if (doc.source !== "site" || doc.status === "draft") throw new HttpError(400, "В Drive сохраняются только сформированные документы сайта");
  const conn = await getConnection();
  if (conn.status !== "connected") {
    await q("UPDATE documents SET sync_status='pending', sync_error='Google Drive не подключён' WHERE id=$1", [docId]);
    return { status: "pending" as const };
  }
  try {
    if (!doc.pdf_file_id) {
      const made = await ensurePdf(docId);
      if (!made.ok) throw new Error(`PDF не создан: ${made.error}`);
      doc.pdf_file_id = (await q1<{ pdf_file_id: string }>("SELECT pdf_file_id FROM documents WHERE id=$1", [docId]))!.pdf_file_id;
    }
    const src = doc.source_file_id ? await getFile(doc.source_file_id) : null;
    const pdf = doc.pdf_file_id ? await getFile(doc.pdf_file_id) : null;
    if (!src || !pdf) throw new Error("Локальные файлы документа не найдены");
    const ext = src.meta.original_name.split(".").pop() || "xlsx";
    const props = { documentOfficeId: doc.id };
    let result: { source: DFile; pdf: DFile; conflict?: boolean; path?: string; note?: string };

    if (doc.drive_file_id) {
      // revision of an existing upload: check the original was not changed in Drive meanwhile
      let remote: DFile | null = null;
      try {
        remote = await getMeta(doc.drive_file_id);
      } catch {
        remote = null;
      }
      if (remote && !remote.trashed && (!doc.drive_md5 || remote.md5Checksum === doc.drive_md5)) {
        const s = await updateFileContent(doc.drive_file_id, src.meta.mime, src.data);
        const p = doc.drive_pdf_file_id ? await updateFileContent(doc.drive_pdf_file_id, "application/pdf", pdf.data) : await uploadFile(doc.drive_folder_id || remote.parents![0], pdf.meta.original_name, "application/pdf", pdf.data, props);
        result = { source: s, pdf: p };
      } else {
        // conflict: original changed (or removed) in Drive -> keep it, save this version separately
        const v = await q1<{ v: number }>("SELECT max(version) v FROM document_versions WHERE document_id=$1", [docId]);
        const folder = doc.drive_folder_id || remote?.parents?.[0];
        if (!folder) throw new Error("Не найдена папка документа в Drive");
        const suffix = ` (версия ${v?.v || 2})`;
        const s = await uploadFile(folder, src.meta.original_name.replace(/(\.\w+)$/, `${suffix}$1`), src.meta.mime, src.data, props);
        const p = await uploadFile(folder, pdf.meta.original_name.replace(/(\.\w+)$/, `${suffix}$1`), "application/pdf", pdf.data, props);
        result = { source: s, pdf: p, conflict: true };
      }
    } else {
      const target = await resolveTarget(doc, false);
      if (!target.ok) {
        await q("UPDATE documents SET sync_status='error', sync_error=$2 WHERE id=$1", [docId, target.reason]);
        return { status: "error" as const, error: target.reason };
      }
      const folderId = target.folderId!;
      const existing = await listChildren(folderId);
      const nameSrc = `${target.fileBase}.${ext}`;
      const namePdf = `${target.fileBase}.pdf`;
      const clash = existing.filter((f) => f.name === nameSrc || f.name === namePdf);
      let suffix = "";
      if (clash.length) suffix = ` (сайт ${new Date().toISOString().slice(0, 10)})`; // never overwrite someone else's file
      const s = await uploadFile(folderId, nameSrc.replace(/(\.\w+)$/, `${suffix}$1`), src.meta.mime, src.data, props);
      const p = await uploadFile(folderId, namePdf.replace(/(\.\w+)$/, `${suffix}$1`), "application/pdf", pdf.data, props);
      result = { source: s, pdf: p, path: target.path, note: (target as { note?: string }).note, conflict: clash.length > 0 };
    }
    const folderId = result.source.parents?.[0] ?? doc.drive_folder_id;
    await q(
      `UPDATE documents SET drive_file_id=$2, drive_pdf_file_id=$3, drive_web_link=$4, drive_pdf_web_link=$5, drive_md5=$6, drive_modified_time=$7,
         drive_folder_id=$8, sync_status=$9, sync_error=$10, last_synced_at=now(), updated_at=now() WHERE id=$1`,
      [docId, result.source.id, result.pdf.id, result.source.webViewLink, result.pdf.webViewLink, result.source.md5Checksum ?? null, result.source.modifiedTime ?? null, folderId, result.conflict ? "conflict" : "synced", result.conflict ? "В Drive уже был файл с изменениями — новая версия сохранена отдельным файлом" : null],
    );
    await q(
      `UPDATE document_versions SET drive_file_id=$2, drive_pdf_file_id=$3 WHERE document_id=$1 AND version=(SELECT max(version) FROM document_versions WHERE document_id=$1)`,
      [docId, result.source.id, result.pdf.id],
    );
    for (const f of [result.source, result.pdf]) {
      await q(
        `INSERT INTO drive_files(drive_id, name, mime, parent_id, company_id, is_folder, md5, size, modified_time, web_link, path, parsed, document_id)
         VALUES ($1,$2,$3,$4,$5,false,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (drive_id) DO UPDATE SET md5=EXCLUDED.md5, modified_time=EXCLUDED.modified_time, document_id=EXCLUDED.document_id, last_seen_at=now(), trashed=false`,
        [f.id, f.name, f.mimeType, f.parents?.[0] ?? null, doc.company_id, f.md5Checksum ?? null, f.size ? Number(f.size) : null, f.modifiedTime ?? null, f.webViewLink ?? null, result.path ? `${result.path}/${f.name}` : f.name, JSON.stringify(parseDocFileName(f.name!)), docId],
      );
    }
    await docEvent(docId, userId, result.conflict ? "drive.conflict" : "drive.uploaded", { file: result.source.name, link: result.source.webViewLink, path: result.path, note: result.note });
    let registry: unknown = null;
    try {
      registry = await upsertRegistryRow(docId);
    } catch (e) {
      registry = { error: (e as Error).message };
    }
    return { status: result.conflict ? ("conflict" as const) : ("synced" as const), link: result.source.webViewLink, registry, note: result.note };
  } catch (e) {
    const msg = (e as Error).message;
    await q("UPDATE documents SET sync_status='error', sync_error=$2 WHERE id=$1", [docId, msg.slice(0, 1000)]);
    await docEvent(docId, userId, "drive.error", { error: msg });
    return { status: "error" as const, error: msg };
  }
}
