import path from "node:path";
import { z } from "zod";
import JSZip from "jszip";
import { q, q1, tx } from "./db";
import { audit } from "./audit";
import { HttpError, bad, notFound } from "./http";
import { saveFile, getFile } from "./storage";
import { convertOffice, toPdf } from "./pdf";
import { detectXlsx, mappingFromDetection, renderXlsx } from "./templates/xlsx";
import { detectDocx, docxMappingFromDetection, renderDocx } from "./templates/docx";
import type { DetectionResult, TemplateMapping, RenderContext } from "./templates/types";
import { DOC_TYPE_IDS } from "@/lib/doctypes";

export const MAX_TEMPLATE_BYTES = 15 * 1024 * 1024;

const MIME: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};
export const mimeFor = (fmt: string) => MIME[fmt] || "application/octet-stream";

/** Detect real format from magic bytes + container contents (never trust the extension alone). */
export async function sniffOfficeFormat(buf: Buffer, filename: string): Promise<"xlsx" | "docx" | "pdf" | "doc" | "xls"> {
  const ext = path.extname(filename).toLowerCase().replace(".", "");
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") {
    if (ext !== "pdf") throw bad("Расширение файла не соответствует содержимому (PDF)");
    return "pdf";
  }
  if (buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buf);
    } catch {
      throw bad("Повреждённый файл Office");
    }
    if (zip.file("word/document.xml")) {
      if (!["docx", "docm", "dotx"].includes(ext)) throw bad("Расширение файла не соответствует содержимому (DOCX)");
      if (zip.file("word/vbaProject.bin")) throw bad("Документы с макросами не поддерживаются");
      return "docx";
    }
    if (zip.file("xl/workbook.xml")) {
      if (!["xlsx", "xlsm", "xltx"].includes(ext)) throw bad("Расширение файла не соответствует содержимому (XLSX)");
      return "xlsx"; // macros (vbaProject.bin) are stripped on conversion below
    }
    throw bad("Неподдерживаемый формат архива");
  }
  if (buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    if (ext === "doc") return "doc";
    if (ext === "xls") return "xls";
    throw bad("Старый формат Office: используйте расширение .doc или .xls");
  }
  throw bad("Поддерживаются DOCX, XLSX, DOC, XLS и PDF");
}

/** Remove VBA macros from an xlsm so the stored template is a clean xlsx. */
async function stripMacros(buf: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buf);
  if (!zip.file("xl/vbaProject.bin")) return buf;
  zip.remove("xl/vbaProject.bin");
  let ct = await zip.file("[Content_Types].xml")!.async("string");
  ct = ct.replace(/<Override[^>]*vbaProject[^>]*\/>/g, "").replace(/application\/vnd\.ms-excel\.sheet\.macroEnabled\.main\+xml/g, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml");
  zip.file("[Content_Types].xml", ct);
  const rels = await zip.file("xl/_rels/workbook.xml.rels")!.async("string");
  zip.file("xl/_rels/workbook.xml.rels", rels.replace(/<Relationship[^>]*vbaProject[^>]*\/>/g, ""));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export async function prepareTemplateFile(buf: Buffer, filename: string): Promise<{ buf: Buffer; format: "xlsx" | "docx" | "pdf"; converted: boolean }> {
  if (buf.length > MAX_TEMPLATE_BYTES) throw bad("Файл больше 15 МБ");
  const kind = await sniffOfficeFormat(buf, filename);
  if (kind === "doc") return { buf: await convertOffice(buf, "doc", "docx"), format: "docx", converted: true };
  if (kind === "xls") return { buf: await convertOffice(buf, "xls", "xlsx"), format: "xlsx", converted: true };
  if (kind === "xlsx") return { buf: await stripMacros(buf), format: "xlsx", converted: false };
  return { buf, format: kind, converted: false };
}

export async function detect(buf: Buffer, format: string): Promise<DetectionResult> {
  if (format === "xlsx") return detectXlsx(buf);
  if (format === "docx") return detectDocx(buf);
  return { format: "pdf", fields: [], items: null };
}

export function defaultMapping(d: DetectionResult): TemplateMapping {
  if (d.format === "xlsx") return mappingFromDetection(d);
  if (d.format === "docx") return docxMappingFromDetection(d);
  return { format: "pdf" };
}

const metaSchema = z.object({
  name: z.string().trim().min(1, "Укажите название").max(200),
  doc_type: z.enum(DOC_TYPE_IDS),
  company_id: z.string().uuid().nullable().optional(),
  is_default: z.boolean().optional(),
});

export async function createTemplate(opts: {
  buf: Buffer;
  filename: string;
  meta: unknown;
  userId: string;
  sourceDriveFileId?: string | null;
}) {
  const meta = metaSchema.parse(opts.meta);
  const prepared = await prepareTemplateFile(opts.buf, opts.filename);
  const detected = await detect(prepared.buf, prepared.format);
  const mapping = defaultMapping(detected);
  return tx(async (c) => {
    const original = await saveFile(opts.buf, opts.filename, "application/octet-stream", c);
    const working = prepared.converted || prepared.buf !== opts.buf
      ? await saveFile(prepared.buf, opts.filename.replace(/\.(doc|xls|xlsm)$/i, `.${prepared.format}`), mimeFor(prepared.format), c)
      : original;
    const t = await q1<{ id: string }>(
      `INSERT INTO templates(name, doc_type, company_id, format, is_default, source_drive_file_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [meta.name, meta.doc_type, meta.company_id ?? null, prepared.format, Boolean(meta.is_default), opts.sourceDriveFileId ?? null],
      c,
    );
    await q(
      `INSERT INTO template_versions(template_id, version, file_id, original_file_id, mapping, detected, comment) VALUES ($1,1,$2,$3,$4,$5,$6)`,
      [t!.id, working.id, original.id, JSON.stringify(mapping), JSON.stringify(detected), "Загрузка"],
      c,
    );
    if (meta.is_default) await setDefault(t!.id, c);
    await audit(opts.userId, "template.create", "template", t!.id, { name: meta.name, format: prepared.format }, c);
    return t;
  });
}

async function setDefault(id: string, c: Parameters<typeof q>[2]) {
  const t = await q1<{ doc_type: string; company_id: string | null }>("SELECT doc_type, company_id FROM templates WHERE id=$1", [id], c);
  if (!t) return;
  await q("UPDATE templates SET is_default=false WHERE doc_type=$1 AND company_id IS NOT DISTINCT FROM $2 AND id<>$3", [t.doc_type, t.company_id, id], c);
  await q("UPDATE templates SET is_default=true WHERE id=$1", [id], c);
}

export async function listTemplates(filter: { company_id?: string | null; doc_type?: string | null; includeArchived?: boolean } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!filter.includeArchived) where.push("NOT t.archived");
  if (filter.company_id) {
    params.push(filter.company_id);
    where.push(`(t.company_id=$${params.length} OR t.company_id IS NULL)`);
  }
  if (filter.doc_type) {
    params.push(filter.doc_type);
    where.push(`t.doc_type=$${params.length}`);
  }
  return q(
    `SELECT t.*, co.short_name AS company_name,
       (SELECT count(*) FROM documents d WHERE d.template_id=t.id)::int AS documents_count
     FROM templates t LEFT JOIN companies co ON co.id=t.company_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY t.doc_type, co.short_name NULLS FIRST, t.name`,
    params,
  );
}

export async function getTemplate(id: string) {
  const t = await q1<{ current_version: number; format: string; company_id: string | null; doc_type: string; [k: string]: unknown }>(
    "SELECT t.*, co.short_name AS company_name FROM templates t LEFT JOIN companies co ON co.id=t.company_id WHERE t.id=$1",
    [id],
  );
  if (!t) throw notFound("Шаблон не найден");
  const versions = await q(
    `SELECT v.id, v.version, v.comment, v.created_at, v.file_id, v.original_file_id, f.original_name, f.size
     FROM template_versions v JOIN files f ON f.id=v.file_id WHERE v.template_id=$1 ORDER BY v.version DESC`,
    [id],
  );
  const current = await q1<{ mapping: TemplateMapping; detected: DetectionResult; file_id: string }>(
    "SELECT * FROM template_versions WHERE template_id=$1 AND version=$2",
    [id, t.current_version],
  );
  return { ...t, versions, mapping: current?.mapping, detected: current?.detected, file_id: current?.file_id };
}

export async function getTemplateVersion(id: string, version?: number) {
  const t = await q1<{ current_version: number; format: string }>("SELECT current_version, format FROM templates WHERE id=$1", [id]);
  if (!t) throw notFound("Шаблон не найден");
  const v = await q1<{ version: number; file_id: string; mapping: TemplateMapping }>(
    "SELECT version, file_id, mapping FROM template_versions WHERE template_id=$1 AND version=$2",
    [id, version ?? t.current_version],
  );
  if (!v) throw notFound("Версия шаблона не найдена");
  return { ...v, format: t.format };
}

const mappingSchema = z.object({
  format: z.enum(["xlsx", "docx", "pdf"]),
  cells: z.record(z.string(), z.string().max(2000)).optional(),
  items: z
    .object({ sheet: z.string(), row: z.number().int().positive(), columns: z.record(z.string().regex(/^[A-Z]{1,3}$/), z.string().max(500)) })
    .optional()
    .nullable()
    .transform((v) => v ?? undefined),
  replacements: z.array(z.object({ find: z.string().min(1).max(500), expr: z.string().max(2000) })).optional(),
  pdf: z.object({ fitWidth: z.boolean().optional(), onePage: z.boolean().optional(), orientation: z.enum(["auto", "portrait", "landscape"]).optional() }).optional(),
});

export async function updateTemplate(id: string, input: unknown, userId: string) {
  const body = z
    .object({
      name: z.string().trim().min(1).max(200).optional(),
      doc_type: z.enum(DOC_TYPE_IDS).optional(),
      company_id: z.string().uuid().nullable().optional(),
      is_default: z.boolean().optional(),
      archived: z.boolean().optional(),
      mapping: mappingSchema.optional(),
      comment: z.string().max(300).optional(),
    })
    .parse(input);
  const t = await getTemplate(id);
  return tx(async (c) => {
    await q(
      `UPDATE templates SET name=coalesce($2,name), doc_type=coalesce($3,doc_type),
        company_id=CASE WHEN $4::boolean THEN $5::uuid ELSE company_id END,
        archived=coalesce($6,archived), updated_at=now() WHERE id=$1`,
      [id, body.name ?? null, body.doc_type ?? null, body.company_id !== undefined, body.company_id ?? null, body.archived ?? null],
      c,
    );
    if (body.mapping) {
      // New version: documents keep the version they were generated with.
      const cur = await q1<{ file_id: string; original_file_id: string; detected: unknown }>(
        "SELECT * FROM template_versions WHERE template_id=$1 AND version=$2",
        [id, t.current_version],
        c,
      );
      const nv = t.current_version + 1;
      await q(
        "INSERT INTO template_versions(template_id, version, file_id, original_file_id, mapping, detected, comment) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [id, nv, cur!.file_id, cur!.original_file_id, JSON.stringify(body.mapping), JSON.stringify(cur!.detected), body.comment || "Изменение полей"],
        c,
      );
      await q("UPDATE templates SET current_version=$2 WHERE id=$1", [id, nv], c);
    }
    if (body.is_default) await setDefault(id, c);
    else if (body.is_default === false) await q("UPDATE templates SET is_default=false WHERE id=$1", [id], c);
    await audit(userId, "template.update", "template", id, { mapping: Boolean(body.mapping) }, c);
    return { ok: true };
  });
}

export async function uploadTemplateVersion(id: string, buf: Buffer, filename: string, userId: string) {
  const t = await getTemplate(id);
  const prepared = await prepareTemplateFile(buf, filename);
  if (prepared.format !== t.format) throw bad(`Новая версия должна быть в формате ${String(t.format).toUpperCase()}`);
  const detected = await detect(prepared.buf, prepared.format);
  const mapping = defaultMapping(detected);
  return tx(async (c) => {
    const original = await saveFile(buf, filename, "application/octet-stream", c);
    const working = prepared.buf !== buf ? await saveFile(prepared.buf, filename, mimeFor(prepared.format), c) : original;
    const nv = t.current_version + 1;
    await q(
      "INSERT INTO template_versions(template_id, version, file_id, original_file_id, mapping, detected, comment) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [id, nv, working.id, original.id, JSON.stringify(mapping), JSON.stringify(detected), "Новый файл"],
      c,
    );
    await q("UPDATE templates SET current_version=$2, updated_at=now() WHERE id=$1", [id, nv], c);
    await audit(userId, "template.version", "template", id, { version: nv }, c);
    return { version: nv };
  });
}

/** Render a template version with a context -> { source, pdf } */
export async function renderTemplate(templateId: string, version: number | undefined, ctx: RenderContext, opts: { pdf?: boolean } = {}) {
  const v = await getTemplateVersion(templateId, version);
  if (v.format === "pdf") throw new HttpError(400, "PDF-шаблон служит только образцом. Загрузите DOCX или XLSX для генерации.");
  const f = await getFile(v.file_id);
  if (!f) throw notFound("Файл шаблона не найден");
  const source = v.format === "xlsx" ? await renderXlsx(f.data, v.mapping, ctx) : await renderDocx(f.data, v.mapping, ctx);
  const pdf = opts.pdf === false ? null : await toPdf(source, v.format, v.mapping?.pdf ?? {});
  return { source, pdf, format: v.format as "xlsx" | "docx", version: v.version, pdfOptions: v.mapping?.pdf ?? {} };
}
