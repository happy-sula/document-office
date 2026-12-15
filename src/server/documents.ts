import { z } from "zod";
import type { PoolClient } from "pg";
import { q, q1, tx } from "./db";
import { audit, docEvent } from "./audit";
import { HttpError, bad, notFound } from "./http";
import { saveFile, getFile } from "./storage";
import { reserveNumber, noteManualNumber, peekNumber } from "./numbering";
import { buildContext, computeDoc, type DocData, type CompanySnap } from "./context";
import { checkDocument } from "@/lib/docSchemas";
import { renderTemplate, mimeFor } from "./templatesService";
import { toPdf } from "./pdf";
import { todayAlmaty, isIsoDate, ruDate, yearOf } from "./dates";
import { DOC_TYPE_IDS, STATUS_IDS, docTypeLabel } from "@/lib/doctypes";
import { EFFECTIVE_STATUS_SQL, listPayments } from "./finance";

const money = z.union([z.string(), z.number()]).transform((v) => String(v).replace(/\s/g, "").replace(",", "."));

export const itemSchema = z.object({
  name: z.string().trim().min(1, "Укажите наименование позиции").max(1000),
  code: z.string().trim().max(50).optional().default(""),
  unit: z.string().trim().max(30).default("шт"),
  quantity: money.refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) > 0, "Количество должно быть > 0 (до 3 знаков)"),
  unit_price: money.refine((v) => /^\d+(\.\d{1,2})?$/.test(v), "Цена: число, до 2 знаков после запятой"),
  work_date: z.string().optional().default(""),
  report_info: z.string().trim().max(500).optional(),
  qty_requested: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === undefined ? undefined : String(v).replace(/\s/g, "").replace(",", ".")))
    .refine((v) => v === undefined || v === "" || /^\d+(\.\d{1,3})?$/.test(v), "Количество «подлежит отпуску»: число (до 3 знаков)"),
  vat_rate: z
    .string()
    .trim()
    .optional()
    .refine((v) => v === undefined || v === "" || v === "none" || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) <= 100), "Ставка НДС: «Без НДС» или процент"),
  excise_rate: z.string().trim().max(30).optional(),
  excise_amount: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === undefined ? undefined : String(v).replace(/\s/g, "").replace(",", ".")))
    .refine((v) => v === undefined || v === "" || /^\d+(\.\d{1,2})?$/.test(v), "Сумма акциза: число"),
});

const clientInline = z.object({
  name: z.string().trim().max(500).default(""),
  bin: z.string().trim().regex(/^(\d{12})?$/, "ИИН/БИН — 12 цифр").default(""),
  address: z.string().trim().max(500).default(""),
  phone: z.string().trim().max(100).optional().default(""),
  email: z.string().trim().max(200).optional().default(""),
  bank_name: z.string().trim().max(200).optional().default(""),
  bik: z.string().trim().max(20).optional().default(""),
  iik: z.string().trim().max(40).optional().default(""),
  director_name: z.string().trim().max(200).optional().default(""),
  director_position: z.string().trim().max(200).optional().default(""),
  kbe: z.string().trim().max(10).optional().default(""),
});

export const draftSchema = z.object({
  company_id: z.string().uuid("Выберите компанию"),
  doc_type: z.enum(DOC_TYPE_IDS),
  template_id: z.string().uuid().nullable().optional(),
  client_id: z.string().uuid().nullable().optional(),
  client: clientInline.default({ name: "", bin: "", address: "", phone: "", email: "", bank_name: "", bik: "", iik: "", director_name: "", director_position: "", kbe: "" }),
  save_client: z.boolean().optional(),
  number: z.string().trim().max(50).optional().default(""),
  date: z.string().refine(isIsoDate, "Некорректная дата"),
  items: z.array(itemSchema).max(500).default([]),
  // Document fields of every type (see src/lib/docSchemas.ts); unknown keys are kept, values are text.
  fields: z
    .record(z.string().regex(/^[a-z_][a-z0-9_]*$/i), z.string().max(5000))
    .default({})
    .refine((f) => !f.work_date_mode || ["current", "manual", "dash"].includes(f.work_date_mode), "Некорректный режим даты выполнения работ")
    .refine((f) => Object.keys(f).length <= 100, "Слишком много полей"),
  extra: z.record(z.string().regex(/^[a-z_][a-z0-9_]*$/i), z.string().max(5000)).optional().default({}),
  basis_document_id: z.string().uuid().nullable().optional(),
  due_date: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || isIsoDate(v), "Некорректный срок оплаты"),
});
export type DraftInput = z.infer<typeof draftSchema>;

type DocRow = {
  id: string;
  company_id: string;
  client_id: string | null;
  doc_type: string;
  number: string;
  doc_date: string;
  doc_year: number;
  status: string;
  source: string;
  template_id: string | null;
  template_version: number | null;
  data: DocData & { number_requested?: string };
  total: string;
  source_file_id: string | null;
  pdf_file_id: string | null;
  drive_file_id: string | null;
  drive_pdf_file_id: string | null;
  payment_status: string;
  avr_status: string;
  title: string;
  client_name: string;
};

async function companySnap(companyId: string, c?: PoolClient): Promise<CompanySnap> {
  const co = await q1<CompanySnap>(
    `SELECT id, full_name, short_name, nickname, legal_form, bin, legal_address, actual_address, phone, email, bank_name, bik, iik, kbe, knp,
            director_name, director_position, signer_name, signer_basis, vat_payer, vat_rate::text FROM companies WHERE id=$1`,
    [companyId],
    c,
  );
  if (!co) throw bad("Компания не найдена");
  return co;
}

async function resolveClient(input: DraftInput, userId: string, c: PoolClient) {
  if (input.client_id) {
    const cl = await q1<Record<string, string>>("SELECT * FROM clients WHERE id=$1", [input.client_id], c);
    if (!cl) throw bad("Клиент не найден");
    // inline edits override the card for this document only
    const merged = { ...cl, ...Object.fromEntries(Object.entries(input.client).filter(([, v]) => v)) };
    return { id: cl.id, snap: { id: cl.id, name: merged.name, bin: merged.bin, address: merged.address, phone: merged.phone, email: merged.email, bank_name: merged.bank_name, bik: merged.bik, iik: merged.iik, director_name: merged.director_name, director_position: merged.director_position, kbe: merged.kbe } };
  }
  if (input.client.name && input.save_client) {
    const existing = input.client.bin ? await q1<{ id: string }>("SELECT id FROM clients WHERE bin=$1", [input.client.bin], c) : null;
    if (existing) return { id: existing.id, snap: { ...input.client, id: existing.id } };
    const row = await q1<{ id: string }>(
      "INSERT INTO clients(name, bin, address, phone, email, bank_name, bik, iik, director_name, director_position, kbe) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id",
      [input.client.name, input.client.bin, input.client.address, input.client.phone, input.client.email, input.client.bank_name, input.client.bik, input.client.iik, input.client.director_name, input.client.director_position, input.client.kbe],
      c,
    );
    await audit(userId, "client.create", "client", row!.id, { from: "document" }, c);
    return { id: row!.id, snap: { ...input.client, id: row!.id } };
  }
  return { id: null, snap: { ...input.client, id: null } };
}

function titleFor(docType: string, number: string, date: string, client: string) {
  const n = number ? ` №${number}` : "";
  return `${docTypeLabel(docType, "fileLabel")}${n} от ${ruDate(date)}${client ? ` - ${client}` : ""}`;
}

async function validateTemplate(templateId: string | null | undefined, companyId: string, docType: string, c: PoolClient) {
  if (!templateId) return;
  const t = await q1<{ company_id: string | null; doc_type: string; archived: boolean }>("SELECT company_id, doc_type, archived FROM templates WHERE id=$1", [templateId], c);
  if (!t) throw bad("Шаблон не найден");
  // Company isolation: a template bound to another company can never be used.
  if (t.company_id && t.company_id !== companyId) throw bad("Этот шаблон принадлежит другой компании");
  if (t.doc_type !== docType) throw bad("Шаблон предназначен для другого типа документа");
}

export async function saveDraft(id: string | null, raw: unknown, userId: string) {
  const input = draftSchema.parse(raw);
  return tx(async (c) => {
    await validateTemplate(input.template_id, input.company_id, input.doc_type, c);
    const company = await companySnap(input.company_id, c);
    const client = await resolveClient(input, userId, c);
    const data: DocData & { number_requested?: string } = {
      company,
      client: client.snap,
      items: input.items,
      fields: input.fields,
      extra: input.extra,
      number_requested: input.number,
    };
    const totals = computeDoc(input.items, company, input.doc_type, input.fields);
    const title = titleFor(input.doc_type, input.number, input.date, client.snap.name);
    if (id) {
      const cur = await q1<DocRow>("SELECT * FROM documents WHERE id=$1 FOR UPDATE", [id], c);
      if (!cur) throw notFound("Документ не найден");
      if (cur.status !== "draft") throw new HttpError(409, "Документ уже создан. Используйте «Изменить с новой версией».");
      await q(
        `UPDATE documents SET company_id=$2, client_id=$3, doc_type=$4, doc_date=$5, doc_year=$6, template_id=$7, data=$8, total=$9, vat_total=$10,
          client_name=$11, client_bin=$12, title=$13, basis_document_id=$14, due_date=$15, updated_at=now() WHERE id=$1`,
        [id, input.company_id, client.id, input.doc_type, input.date, yearOf(input.date), input.template_id ?? null, JSON.stringify(data), totals.total, totals.vat, client.snap.name, client.snap.bin, title, input.basis_document_id ?? null, input.due_date],
        c,
      );
      await docEvent(id, userId, "draft.update", {}, c);
      return { id };
    }
    const row = await q1<{ id: string }>(
      `INSERT INTO documents(company_id, client_id, doc_type, doc_date, doc_year, template_id, data, total, vat_total, client_name, client_bin, title, basis_document_id, created_by, status, source, due_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'draft','site',$15) RETURNING id`,
      [input.company_id, client.id, input.doc_type, input.date, yearOf(input.date), input.template_id ?? null, JSON.stringify(data), totals.total, totals.vat, client.snap.name, client.snap.bin, title, input.basis_document_id ?? null, userId, input.due_date],
      c,
    );
    await docEvent(row!.id, userId, "draft.create", {}, c);
    await audit(userId, "document.draft", "document", row!.id, {}, c);
    return { id: row!.id };
  });
}

/** Checks of the document type (src/lib/docSchemas.ts): the same rules as in the form. */
function requireComplete(doc: DocRow) {
  const errs: string[] = [];
  if (!doc.template_id) errs.push("Выберите шаблон");
  const r = checkDocument(
    {
      doc_type: doc.doc_type,
      date: String(doc.doc_date).slice(0, 10),
      client: (doc.data.client || {}) as Record<string, string>,
      company: null,
      items: (doc.data.items || []) as unknown as Record<string, string>[],
      fields: (doc.data.fields || {}) as Record<string, string>,
    },
    { forGenerate: true },
  );
  errs.push(...r.errors);
  if (errs.length) throw bad(errs.join(". "), errs);
}

async function renderAndStore(doc: DocRow, number: string, c: PoolClient) {
  const ctx = buildContext({ docType: doc.doc_type, number, date: doc.doc_date, data: doc.data });
  // PDF is made after commit (ensurePdf): keeps the transaction short and the document safe if conversion fails.
  const r = await renderTemplate(doc.template_id!, undefined, ctx, { pdf: false });
  const base = titleFor(doc.doc_type, number, doc.doc_date, doc.data.client?.name || "").replace(/[\\/:*?"<>|]+/g, " ").trim();
  const src = await saveFile(r.source, `${base}.${r.format}`, mimeFor(r.format), c);
  return { src, pdf: { id: null as string | null }, templateVersion: r.version, title: base };
}

/** Create the PDF for the current version if it is missing. Returns an error text instead of throwing. */
export async function ensurePdf(id: string): Promise<{ ok: boolean; error?: string }> {
  const doc = await q1<{ source_file_id: string | null; pdf_file_id: string | null; template_id: string | null; template_version: number | null; title: string | null }>(
    "SELECT source_file_id, pdf_file_id, template_id, template_version, title FROM documents WHERE id=$1",
    [id],
  );
  if (!doc) throw notFound("Документ не найден");
  if (doc.pdf_file_id) return { ok: true };
  if (!doc.source_file_id) return { ok: false, error: "Нет исходного файла" };
  const src = await getFile(doc.source_file_id);
  if (!src) return { ok: false, error: "Исходный файл не найден" };
  const ext = src.meta.original_name.split(".").pop() || "xlsx";
  let opts = {};
  if (doc.template_id) {
    const tv = await q1<{ mapping: { pdf?: object } }>(
      "SELECT mapping FROM template_versions WHERE template_id=$1 AND ($2::int IS NULL OR version=$2) ORDER BY version DESC LIMIT 1",
      [doc.template_id, doc.template_version],
    );
    opts = tv?.mapping?.pdf ?? {};
  }
  try {
    const pdf = await toPdf(src.data, ext, opts);
    const name = src.meta.original_name.replace(/\.[^.]+$/, ".pdf");
    await tx(async (c) => {
      const f = await saveFile(pdf, name, "application/pdf", c);
      await q("UPDATE documents SET pdf_file_id=$2, updated_at=now() WHERE id=$1 AND pdf_file_id IS NULL", [id, f.id], c);
      await q("UPDATE document_versions SET pdf_file_id=$2 WHERE document_id=$1 AND source_file_id=$3 AND pdf_file_id IS NULL", [id, f.id, doc.source_file_id], c);
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Draft -> Created: reserve number atomically, render the template, store files,
 * write version 1. Drive upload / registry happen afterwards (see afterCreate).
 */
export async function finalizeDocument(id: string, userId: string) {
  return tx(async (c) => {
    const doc = await q1<DocRow>("SELECT * FROM documents WHERE id=$1 FOR UPDATE", [id], c);
    if (!doc) throw notFound("Документ не найден");
    if (doc.status !== "draft") throw new HttpError(409, "Документ уже сформирован");
    requireComplete(doc);
    // refresh company snapshot at generation time (never from another company)
    doc.data.company = await companySnap(doc.company_id, c);
    let number = (doc.data.number_requested || "").trim();
    if (number) {
      const taken = await q1("SELECT 1 FROM documents WHERE company_id=$1 AND doc_type=$2 AND doc_year=$3 AND number=$4 AND source='site' AND id<>$5", [doc.company_id, doc.doc_type, doc.doc_year, number, id], c);
      if (taken) throw new HttpError(409, `Номер ${number} уже занят для этого типа документа и компании`);
      await noteManualNumber(c, doc.company_id, doc.doc_type, number, doc.doc_year);
    } else {
      number = (await reserveNumber(c, doc.company_id, doc.doc_type, doc.doc_year)).number;
    }
    const n = /^\D*0*(\d+)/.exec(number);
    const files = await renderAndStore(doc, number, c);
    await q(
      `UPDATE documents SET status='created', number=$2, number_int=$3, data=$4, source_file_id=$5, pdf_file_id=$6, template_version=$7, title=$8,
         sync_status='pending', avr_status=CASE WHEN doc_type='avr' THEN 'created' ELSE avr_status END,
         payment_status=CASE WHEN doc_type IN ('invoice') THEN 'unpaid' ELSE 'na' END, updated_at=now() WHERE id=$1`,
      [id, number, n ? Number(n[1]) : null, JSON.stringify(doc.data), files.src.id, files.pdf.id, files.templateVersion, files.title],
      c,
    );
    await q(
      "INSERT INTO document_versions(document_id, version, source_file_id, pdf_file_id, data, reason, created_by) VALUES ($1,1,$2,$3,$4,$5,$6)",
      [id, files.src.id, files.pdf.id, JSON.stringify(doc.data), "Создание", userId],
      c,
    );
    // linked invoice: mark that an АВР exists
    if (doc.doc_type === "avr" && (doc as unknown as { basis_document_id: string | null }).basis_document_id) {
      await q("UPDATE documents SET avr_status='created', updated_at=now() WHERE id=$1 AND doc_type='invoice'", [(doc as unknown as { basis_document_id: string }).basis_document_id], c);
    }
    await docEvent(id, userId, "created", { number }, c);
    await audit(userId, "document.create", "document", id, { number, type: doc.doc_type }, c);
    return { id, number };
  });
}

/** Edit an already generated document: never overwrites silently — creates a new version. */
export async function reviseDocument(id: string, raw: unknown, reason: string, userId: string) {
  const input = draftSchema.parse(raw);
  if (!reason.trim()) throw bad("Укажите причину изменения");
  return tx(async (c) => {
    const doc = await q1<DocRow>("SELECT * FROM documents WHERE id=$1 FOR UPDATE", [id], c);
    if (!doc) throw notFound("Документ не найден");
    if (doc.status === "draft") throw bad("Черновик редактируется обычным сохранением");
    if (doc.source !== "site") throw bad("Документ импортирован из Drive — его оригинал редактируется в Google Drive");
    if (input.company_id !== doc.company_id) throw bad("Нельзя сменить компанию у созданного документа. Создайте копию.");
    if (input.doc_type !== doc.doc_type) throw bad("Нельзя сменить тип созданного документа");
    await validateTemplate(input.template_id, doc.company_id, doc.doc_type, c);
    // a new version keeps the company requisites the document was issued with (changed requisites apply to new documents only)
    const company = doc.data.company?.bin !== undefined ? doc.data.company : await companySnap(doc.company_id, c);
    const client = await resolveClient(input, userId, c);
    const data: DocData = { company, client: client.snap, items: input.items, fields: input.fields, extra: input.extra };
    const next: DocRow = { ...doc, data, doc_date: input.date, template_id: input.template_id ?? doc.template_id };
    requireComplete(next);
    const files = await renderAndStore(next, doc.number, c);
    const totals = computeDoc(input.items, company, doc.doc_type, input.fields);
    const v = await q1<{ v: number }>("SELECT coalesce(max(version),0)+1 AS v FROM document_versions WHERE document_id=$1", [id], c);
    await q(
      "INSERT INTO document_versions(document_id, version, source_file_id, pdf_file_id, data, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [id, v!.v, files.src.id, files.pdf.id, JSON.stringify(data), reason.trim(), userId],
      c,
    );
    await q(
      `UPDATE documents SET data=$2, client_id=$3, doc_date=$4, template_id=$5, template_version=$6, source_file_id=$7, pdf_file_id=$8, total=$9, vat_total=$10,
        client_name=$11, client_bin=$12, title=CASE WHEN title_custom THEN title ELSE $13 END, sync_status='pending', due_date=$14,
        pending_changes=NULL, pending_at=NULL, pending_by=NULL, updated_at=now() WHERE id=$1`,
      [id, JSON.stringify(data), client.id, input.date, next.template_id, files.templateVersion, files.src.id, files.pdf.id, totals.total, totals.vat, client.snap.name, client.snap.bin, files.title, input.due_date],
      c,
    );
    // the total may have changed: payment status is recalculated from registered payments
    const { recalcDocument } = await import("./finance");
    await recalcDocument(id, c, userId);
    await docEvent(id, userId, "revised", { version: v!.v, reason }, c);
    await audit(userId, "document.revise", "document", id, { version: v!.v }, c);
    return { id, version: v!.v };
  });
}

/** Title and comment: no effect on the PDF or the number; history keeps the previous values. */
export const metaSchema = z.object({
  title: z.string().trim().min(1, "Название не может быть пустым").max(300).optional(),
  note: z.string().trim().max(5000).optional(),
});
export async function updateMeta(id: string, raw: unknown, userId: string) {
  const m = metaSchema.parse(raw);
  return tx(async (c) => {
    const doc = await q1<{ title: string; note: string }>("SELECT title, note FROM documents WHERE id=$1 FOR UPDATE", [id], c);
    if (!doc) throw notFound("Документ не найден");
    const changes: Record<string, { from: string; to: string }> = {};
    if (m.title !== undefined && m.title !== doc.title) changes.title = { from: doc.title, to: m.title };
    if (m.note !== undefined && m.note !== doc.note) changes.note = { from: doc.note, to: m.note };
    if (!Object.keys(changes).length) return { ok: true, changed: false };
    await q(
      "UPDATE documents SET title=coalesce($2,title), title_custom=title_custom OR $2::text IS NOT NULL, note=coalesce($3,note), updated_at=now() WHERE id=$1",
      [id, changes.title ? m.title : null, changes.note ? m.note : null],
      c,
    );
    await docEvent(id, userId, "meta", changes, c);
    await audit(userId, "document.meta", "document", id, { fields: Object.keys(changes) }, c);
    return { ok: true, changed: true };
  });
}

/**
 * Edits of a final document are first saved as "pending" (the PDF and the document stay as they were);
 * they become a new version only with "Сформировать новую версию PDF". They can be discarded.
 */
export async function savePending(id: string, raw: unknown, userId: string) {
  const input = draftSchema.parse(raw);
  return tx(async (c) => {
    const doc = await q1<DocRow>("SELECT * FROM documents WHERE id=$1 FOR UPDATE", [id], c);
    if (!doc) throw notFound("Документ не найден");
    if (doc.status === "draft") throw bad("Черновик сохраняется обычным сохранением");
    if (doc.source !== "site") throw bad("Документ импортирован из Drive — его оригинал редактируется в Google Drive");
    if (doc.status === "cancelled") throw bad("Документ отменён — изменять его нельзя");
    if (input.company_id !== doc.company_id || input.doc_type !== doc.doc_type) throw bad("Компания и тип документа не меняются");
    await q("UPDATE documents SET pending_changes=$2, pending_at=now(), pending_by=$3 WHERE id=$1", [id, JSON.stringify(input), userId], c);
    await docEvent(id, userId, "edit.saved", {}, c);
    return { ok: true };
  });
}
export async function discardPending(id: string, userId: string) {
  const r = await q("UPDATE documents SET pending_changes=NULL, pending_at=NULL, pending_by=NULL WHERE id=$1 AND pending_changes IS NOT NULL RETURNING id", [id]);
  if (r.length) await docEvent(id, userId, "edit.discarded", {});
  return { ok: true, discarded: r.length > 0 };
}

export const statusSchema = z.object({
  status: z.enum(STATUS_IDS).optional(),
  payment_status: z.enum(["unpaid", "partial", "paid", "overpaid", "na"]).optional(),
  avr_status: z.enum(["none", "created", "signed", "na"]).optional(),
  reason: z.string().trim().max(1000).optional().default(""),
});

export async function setStatus(id: string, raw: unknown, userId: string) {
  const s = statusSchema.parse(raw);
  return tx(async (c) => {
    const doc = await q1<DocRow>("SELECT * FROM documents WHERE id=$1 FOR UPDATE", [id], c);
    if (!doc) throw notFound("Документ не найден");
    if (s.status === "draft" && doc.status !== "draft") throw bad("Созданный документ нельзя вернуть в черновик");
    if (doc.status === "draft" && s.status && s.status !== "draft" && s.status !== "cancelled") throw bad("Сначала сформируйте документ");
    // "Оплачен" is never set by hand: it comes from registered payments or an explicit manual confirmation with a reason.
    if ((s.status === "paid" || (s.payment_status && s.payment_status !== doc.payment_status)) && doc.doc_type === "invoice") {
      throw bad("Оплата отмечается регистрацией платежа или ручным подтверждением с причиной (раздел «Оплаты» документа)");
    }
    if (s.status === "cancelled" && doc.status !== "draft" && !s.reason) throw bad("Укажите причину отмены документа");
    const payment = doc.doc_type === "invoice" ? doc.payment_status : (s.payment_status ?? doc.payment_status);
    const status = s.status ?? doc.status;
    await q("UPDATE documents SET status=$2, payment_status=$3, avr_status=$4, updated_at=now() WHERE id=$1", [id, status, payment, s.avr_status ?? doc.avr_status], c);
    await docEvent(id, userId, "status", { from: doc.status, to: status, payment_status: payment, avr_status: s.avr_status, reason: s.reason || undefined }, c);
    await audit(userId, "document.status", "document", id, { status, payment }, c);
    return { id, status };
  });
}

export async function deleteDraft(id: string, userId: string) {
  const doc = await q1<DocRow>("SELECT * FROM documents WHERE id=$1", [id]);
  if (!doc) throw notFound();
  if (doc.status !== "draft") throw bad("Удалять можно только черновики. Созданный документ можно отменить.");
  await q("DELETE FROM documents WHERE id=$1", [id]);
  await audit(userId, "document.delete_draft", "document", id, {});
}

/** Copy as a new draft (no number), optionally converting to another type ("на основании"). */
export async function copyDocument(id: string, userId: string, targetType?: string) {
  const doc = await q1<DocRow & { basis_document_id: string | null }>("SELECT * FROM documents WHERE id=$1", [id]);
  if (!doc) throw notFound();
  const type = targetType && (DOC_TYPE_IDS as readonly string[]).includes(targetType) ? targetType : doc.doc_type;
  const based = Boolean(targetType);
  const company = await q1<{ settings: { avr_same_number?: boolean } }>("SELECT settings FROM companies WHERE id=$1", [doc.company_id]);
  const sameNumber = based && type === "avr" && doc.doc_type === "invoice" && company?.settings?.avr_same_number !== false && doc.number;
  const tpl = await q1<{ id: string }>(
    `SELECT id FROM templates WHERE doc_type=$1 AND (company_id=$2 OR company_id IS NULL) AND NOT archived
     ORDER BY (company_id IS NOT NULL) DESC, is_default DESC, updated_at DESC LIMIT 1`,
    [type, doc.company_id],
  );
  const input = {
    company_id: doc.company_id,
    doc_type: type,
    template_id: type === doc.doc_type ? doc.template_id : tpl?.id ?? null,
    client_id: doc.client_id,
    client: {
      ...Object.fromEntries(Object.entries(doc.data.client || {}).filter(([k, v]) => k !== "id" && typeof v === "string")),
      name: doc.data.client?.name || doc.client_name,
      bin: doc.data.client?.bin || "",
      address: doc.data.client?.address || "",
    },
    number: sameNumber ? doc.number : "",
    date: todayAlmaty(),
    items: doc.data.items || [],
    fields: {
      ...(doc.data.fields || {}),
      ...(based && doc.doc_type === "invoice" ? { basis: `Счёт на оплату №${doc.number} от ${ruDate(doc.doc_date)}` } : {}),
      // АВР по умолчанию: «-» в дате выполнения работ
      ...(type === "avr" && doc.doc_type !== "avr" ? { work_date_mode: "dash" as const } : {}),
    },
    extra: doc.data.extra || {},
    basis_document_id: based ? id : null,
  };
  const r = await saveDraft(null, input, userId);
  await docEvent(r.id, userId, based ? "based_on" : "duplicated", { source: id });
  await docEvent(id, userId, based ? "used_as_basis" : "copied", { target: r.id });
  return r;
}

// ---------- queries ----------
export const listSchema = z.object({
  company_id: z.string().uuid().optional(),
  doc_type: z.enum(DOC_TYPE_IDS).optional(),
  status: z.union([z.enum(STATUS_IDS), z.enum(["overdue", "partial"])]).optional(),
  source: z.enum(["site", "drive_import"]).optional(),
  client_id: z.string().uuid().optional(),
  unpaid: z.enum(["1"]).optional(),
  payment: z.enum(["paid", "partial", "unpaid"]).optional(),
  date_from: z.string().refine(isIsoDate).optional(),
  date_to: z.string().refine(isIsoDate).optional(),
  number: z.string().max(50).optional(),
  client: z.string().max(200).optional(),
  q: z.string().max(200).optional(),
  sort: z.enum(["date_desc", "date_asc", "number_desc", "number_asc", "total_desc", "total_asc", "created_desc"]).default("date_desc"),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function listDocuments(raw: Record<string, string | undefined>) {
  const f = listSchema.parse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== "")));
  const build = (includeType: boolean) => {
    const where: string[] = [];
    const p: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      p.push(v);
      where.push(sql.replace("?", `$${p.length}`));
    };
    if (f.company_id) add("d.company_id=?", f.company_id);
    if (includeType && f.doc_type) add("d.doc_type=?", f.doc_type);
    if (f.status) add(`(${EFFECTIVE_STATUS_SQL})=?`, f.status);
    if (f.client_id) add("d.client_id=?", f.client_id);
    if (f.payment === "paid") where.push("d.doc_type='invoice' AND d.status NOT IN ('draft','cancelled') AND d.payment_status IN ('paid','overpaid')");
    if (f.payment === "partial") where.push("d.doc_type='invoice' AND d.status NOT IN ('draft','cancelled') AND d.payment_status='partial'");
    if (f.payment === "unpaid") where.push("d.doc_type='invoice' AND d.status NOT IN ('draft','cancelled') AND d.payment_status='unpaid'");
    if (f.unpaid) where.push("d.doc_type='invoice' AND d.status NOT IN ('draft','cancelled','archived') AND d.payment_status IN ('unpaid','partial')");
    if (f.source) add("d.source=?", f.source);
    if (f.date_from) add("d.doc_date>=?", f.date_from);
    if (f.date_to) add("d.doc_date<=?", f.date_to);
    if (f.number) add("d.number ILIKE ?", `%${f.number.trim()}%`);
    if (f.client) add("d.client_name ILIKE ?", `%${f.client.trim()}%`);
    if (f.q) {
      p.push(`%${f.q.trim()}%`);
      const i = p.length;
      where.push(`(d.client_name ILIKE $${i} OR d.number ILIKE $${i} OR d.title ILIKE $${i} OR d.client_bin ILIKE $${i} OR co.short_name ILIKE $${i})`);
    }
    return { w: where.length ? "WHERE " + where.join(" AND ") : "", p };
  };
  const order = {
    date_desc: "d.doc_date DESC, d.number_int DESC NULLS LAST, d.created_at DESC",
    date_asc: "d.doc_date ASC, d.number_int ASC NULLS LAST",
    number_desc: "d.number_int DESC NULLS LAST, d.number DESC",
    number_asc: "d.number_int ASC NULLS LAST, d.number ASC",
    total_desc: "d.total DESC",
    total_asc: "d.total ASC",
    created_desc: "d.created_at DESC",
  }[f.sort];
  const { w, p } = build(true);
  const rows = await q(
    `SELECT d.id, d.doc_type, d.number, d.doc_date, d.status, d.payment_status, d.avr_status, d.source, d.total::text, d.client_name, d.client_bin, d.title,
            d.company_id, co.short_name AS company_name, d.sync_status, d.drive_web_link, d.drive_pdf_web_link, d.drive_file_id, d.drive_pdf_file_id, d.pdf_file_id, d.created_at,
            d.paid_amount::text, d.due_date, d.manual_paid_reason, ${EFFECTIVE_STATUS_SQL} AS effective_status
     FROM documents d JOIN companies co ON co.id=d.company_id ${w} ORDER BY ${order} LIMIT ${f.limit} OFFSET ${f.offset}`,
    p,
  );
  const agg = await q1<{ total: string; sum: string }>(
    `SELECT count(*)::text total, coalesce(sum(d.total) FILTER (WHERE d.status<>'cancelled'),0)::text sum FROM documents d JOIN companies co ON co.id=d.company_id ${w}`,
    p,
  );
  const nt = build(false);
  const byType = await q<{ doc_type: string; n: number }>(
    `SELECT d.doc_type, count(*)::int n FROM documents d JOIN companies co ON co.id=d.company_id ${nt.w} GROUP BY d.doc_type`,
    nt.p,
  );
  return { rows, total: Number(agg?.total || 0), sum: agg?.sum || "0", byType };
}

export async function getDocument(id: string) {
  const d = await q1<Record<string, unknown>>(
    `SELECT d.*, d.total::text, co.short_name AS company_name, t.name AS template_name, t.format AS template_format,
       sf.original_name AS source_file_name, b.title AS basis_title, d.paid_amount::text, ${EFFECTIVE_STATUS_SQL} AS effective_status
     FROM documents d JOIN companies co ON co.id=d.company_id
     LEFT JOIN templates t ON t.id=d.template_id
     LEFT JOIN files sf ON sf.id=d.source_file_id
     LEFT JOIN documents b ON b.id=d.basis_document_id
     WHERE d.id=$1`,
    [id],
  );
  if (!d) throw notFound("Документ не найден");
  const events = await q(
    "SELECT e.id, e.action, e.details, e.at, u.name AS user_name, u.email AS user_email FROM document_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.document_id=$1 ORDER BY e.at DESC, e.id DESC",
    [id],
  );
  const versions = await q(
    "SELECT v.id, v.version, v.reason, v.created_at, v.source_file_id, v.pdf_file_id, v.drive_file_id FROM document_versions v WHERE v.document_id=$1 ORDER BY v.version DESC",
    [id],
  );
  const related = await q(
    "SELECT id, doc_type, number, doc_date, status, title FROM documents WHERE (basis_document_id=$1 OR id=$2) AND id<>$1",
    [id, d.basis_document_id ?? null],
  );
  const payments = await listPayments({ document_id: id });
  return { ...d, events, versions, related, payments };
}

export async function dashboard() {
  const byType = await q("SELECT doc_type, count(*)::int n FROM documents GROUP BY doc_type");
  const byStatus = await q("SELECT status, count(*)::int n FROM documents GROUP BY status");
  const companies = await q(
    `SELECT c.id, c.short_name, c.drive_folder_id, count(d.id)::int AS n,
            coalesce(sum(d.total) FILTER (WHERE d.doc_type='invoice' AND d.status NOT IN ('cancelled','draft')),0)::text AS invoiced,
            coalesce(sum(CASE WHEN d.payment_status IN ('paid','overpaid') THEN greatest(d.total, d.paid_amount) ELSE d.paid_amount END) FILTER (WHERE d.doc_type='invoice' AND d.status NOT IN ('cancelled','draft')),0)::text AS paid
     FROM companies c LEFT JOIN documents d ON d.company_id=c.id WHERE NOT c.archived GROUP BY c.id ORDER BY c.short_name`,
  );
  const recent = await q(
    `SELECT d.id, d.doc_type, d.number, d.doc_date, d.status, d.total::text, d.client_name, co.short_name AS company_name, d.sync_status, d.source
     FROM documents d JOIN companies co ON co.id=d.company_id ORDER BY d.created_at DESC LIMIT 10`,
  );
  const unpaid = await q1<{ n: number; sum: string }>(
    `SELECT count(*)::int n, coalesce(sum(total - paid_amount),0)::text sum FROM documents
     WHERE doc_type='invoice' AND status NOT IN ('draft','cancelled','archived') AND payment_status IN ('unpaid','partial')`,
  );
  const total = await q1<{ n: number }>("SELECT count(*)::int n FROM documents");
  return { byType, byStatus, companies, recent, unpaid, total: total?.n || 0 };
}

export { peekNumber };
