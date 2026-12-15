/**
 * Checks before a document is generated: the rules of its type (src/lib/docSchemas.ts), empty requisites
 * that the chosen template prints, unknown variables, text that does not fit its cell, leftovers of
 * {{variables}} — on the very file the generator produces (the same renderer as preview and final PDF).
 */
import { q, q1 } from "./db";
import { buildContext, type CompanySnap, type ClientSnap, type DocData } from "./context";
import { getFile } from "./storage";
import { getTemplateVersion } from "./templatesService";
import { inspectXlsx, charsPerLine, renderXlsx } from "./templates/xlsx";
import { exprVars } from "./templates/expr";
import { peekNumber } from "./numbering";
import type { DraftInput } from "./documents";
import type { RenderContext, TemplateMapping } from "./templates/types";
import { allKnownVariables, checkDocument, schemaFor, variablesFor, itemVariablesFor, type CheckResult } from "@/lib/docSchemas";

export type DraftCheck = CheckResult & { number: string };

/** Company and client data exactly as the generator will see them for an unsaved draft. */
export async function draftData(input: DraftInput): Promise<{ data: DocData; number: string }> {
  const company = await q1<CompanySnap>("SELECT *, vat_rate::text FROM companies WHERE id=$1", [input.company_id]);
  if (!company) throw new Error("Компания не найдена");
  let client: ClientSnap = input.client;
  if (input.client_id) {
    const cl = await q1<ClientSnap>("SELECT name, bin, address, phone, email, bank_name, bik, iik, kbe, director_name, director_position FROM clients WHERE id=$1", [input.client_id]);
    if (cl) client = { ...cl, ...Object.fromEntries(Object.entries(input.client).filter(([, v]) => v)) } as ClientSnap;
  }
  const number = input.number || (await peekNumber(input.company_id, input.doc_type, Number(input.date.slice(0, 4))));
  return { data: { company, client, items: input.items, fields: input.fields, extra: input.extra }, number };
}

type TemplateSource = { buf: Buffer; mapping: TemplateMapping; format: string };

async function loadTemplate(templateId: string, version?: number): Promise<TemplateSource | null> {
  const v = await getTemplateVersion(templateId, version);
  const f = await getFile(v.file_id);
  if (!f) return null;
  return { buf: f.data, mapping: v.mapping || { format: v.format as "xlsx" }, format: v.format };
}

/** Variables a template uses: {{…}} in its cells, the cell mapping and the item columns. */
export async function templateVariables(t: TemplateSource): Promise<{ used: Set<string>; cells: Awaited<ReturnType<typeof inspectXlsx>> }> {
  const used = new Set<string>();
  const cells = t.format === "xlsx" ? await inspectXlsx(t.buf) : [];
  for (const c of cells) for (const v of exprVars(c.text)) used.add(v);
  for (const e of Object.values(t.mapping.cells || {})) for (const v of exprVars(e)) used.add(v);
  for (const e of Object.values(t.mapping.items?.columns || {})) for (const v of exprVars(e)) used.add(v);
  for (const r of t.mapping.replacements || []) for (const v of exprVars(r.expr)) used.add(v);
  return { used, cells };
}

function labelOf(docType: string, v: string): string {
  if (v.startsWith("item.")) return itemVariablesFor(docType).find((x) => x.key === v)?.label || v;
  const d = variablesFor(docType).find((x) => x.key === v);
  return d ? `${d.group}: ${d.label}` : v;
}

/** Checks of the generated workbook (overflow, leftovers) + template variables that render empty/unknown. */
export async function checkRendered(docType: string, t: TemplateSource, ctx: RenderContext): Promise<CheckResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { used, cells: tplCells } = await templateVariables(t);
  const known = allKnownVariables();
  for (const v of used) {
    if (!known.has(v) && !(v in ctx.vars)) warnings.push(`В шаблоне неизвестная переменная {{${v}}} — в документе будет пусто. Исправьте её в редакторе шаблона.`);
    else if (!v.startsWith("item.") && ctx.vars[v] !== undefined && ctx.vars[v].text === "" && !["notes", "basis", "attachments", "attachment_pages", "sign_date", "ttn", "ttn_number", "ttn_date", "poa", "poa_number", "poa_date", "poa_issued_by", "responsible_person", "transport_org", "total_excise", "company_nickname", "company_phone", "company_email", "client_phone", "client_email"].includes(v))
      warnings.push(`Пустое значение: ${labelOf(docType, v)} — в документе это место останется пустым. Дополните карточку или форму.`);
  }
  if (t.format !== "xlsx") return { errors, warnings };
  const out = await renderXlsx(t.buf, t.mapping, ctx);
  const staticTexts = new Set(tplCells.filter((c) => !/\{\{/.test(c.text)).map((c) => c.text));
  for (const c of await inspectXlsx(out)) {
    if (/\{\{\s*[\w.]+\s*\}\}/.test(c.text)) errors.push(`Ячейка ${c.ref}: осталась техническая переменная «${c.text.slice(0, 60)}»`);
    if (staticTexts.has(c.text)) continue; // text of the form itself, not filled by us
    const cpl = charsPerLine(c.widthChars, c.fontPt, c.defaultFontPt);
    const lines = c.text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / cpl)), 0);
    const short = c.text.length > 50 ? c.text.slice(0, 50) + "…" : c.text;
    if (!c.wrap && c.text.length > charsPerLine(c.roomChars, c.fontPt, c.defaultFontPt) * 1.1) warnings.push(`Ячейка ${c.ref}: «${short}» длиннее ячейки и может выйти за её границы — сократите текст или включите перенос в шаблоне`);
    else if (c.wrap && lines * c.fontPt * 1.2 > c.heightPt + c.fontPt * 1.3) warnings.push(`Ячейка ${c.ref}: «${short}» может не поместиться по высоте (нужно ~${lines} строк)`);
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

/** Full check of an unsaved/draft document: type rules, company requisites, template output. */
export async function checkDraft(input: DraftInput): Promise<DraftCheck> {
  const { data, number } = await draftData(input);
  const base = checkDocument(
    {
      doc_type: input.doc_type,
      date: input.date,
      client: data.client as unknown as Record<string, string>,
      company: data.company as unknown as Record<string, string>,
      items: input.items as unknown as Record<string, string>[],
      fields: input.fields,
    },
    { forGenerate: true },
  );
  if (!input.template_id) base.errors.unshift("Выберите шаблон (загрузите его в разделе «Шаблоны»)");
  else {
    const tpl = await q1<{ doc_type: string; company_id: string | null }>("SELECT doc_type, company_id FROM templates WHERE id=$1", [input.template_id]);
    if (!tpl) base.errors.push("Шаблон не найден");
    else if (tpl.doc_type !== input.doc_type) base.errors.push("Шаблон предназначен для другого типа документа");
    else {
      const t = await loadTemplate(input.template_id);
      if (t && t.format !== "pdf" && !base.errors.length) {
        const ctx = buildContext({ docType: input.doc_type, number, date: input.date, data });
        const r = await checkRendered(input.doc_type, t, ctx);
        base.errors.push(...r.errors);
        // an empty client/company field is already reported by the form check — don't repeat it
        const dup = (w: string) => {
          const m = /^Пустое значение: [^:]+: (.+?) —/.exec(w);
          return Boolean(m && base.warnings.some((b) => b.includes(`«${m[1]}»`)));
        };
        base.warnings.push(...r.warnings.filter((w) => !dup(w)));
      }
    }
  }
  return { errors: [...new Set(base.errors)], warnings: [...new Set(base.warnings)], number };
}

export type TemplateAnalysis = {
  docType: string;
  used: string[];
  unknown: string[];
  missingExpected: { key: string; label: string }[];
  foreignItemVars: string[];
  hardcoded: { ref: string; text: string; what: string }[];
  itemRow: number | null;
};

/** Template editor: does the template fit its document type, and does it still contain hard-coded requisites? */
export async function analyzeTemplate(templateId: string, version?: number): Promise<TemplateAnalysis> {
  const meta = await q1<{ doc_type: string }>("SELECT doc_type FROM templates WHERE id=$1", [templateId]);
  if (!meta) throw new Error("Шаблон не найден");
  const t = await loadTemplate(templateId, version);
  const docType = meta.doc_type;
  const schema = schemaFor(docType);
  if (!t) return { docType, used: [], unknown: [], missingExpected: [], foreignItemVars: [], hardcoded: [], itemRow: null };
  const { used, cells } = await templateVariables(t);
  const known = allKnownVariables();
  const unknown = [...used].filter((v) => !known.has(v));
  const allowedItem = new Set(schema.itemVariables.map((k) => `item.${k}`));
  const foreignItemVars = [...used].filter((v) => v.startsWith("item.") && known.has(v) && !allowedItem.has(v));
  const missingExpected = schema.expectedVariables.filter((v) => !used.has(v) && !used.has(`${v}_cap`)).map((v) => ({ key: v, label: labelOf(docType, v) }));
  // requisites of any company typed into the template as plain text
  const companies = await q<{ short_name: string; full_name: string; bin: string; iik: string; signer_name: string; director_name: string }>(
    "SELECT short_name, full_name, bin, iik, signer_name, director_name FROM companies",
  );
  const needles: { s: string; what: string }[] = [];
  for (const c of companies) {
    if (c.bin && c.bin.length >= 10) needles.push({ s: c.bin, what: `ИИН/БИН ${c.short_name}` });
    if (c.iik && c.iik.length >= 10) needles.push({ s: c.iik, what: `ИИК ${c.short_name}` });
    for (const n of [c.full_name, c.short_name]) if (n && n.length >= 5) needles.push({ s: n, what: `наименование ${c.short_name}` });
    for (const p of [c.signer_name, c.director_name]) {
      const fam = (p || "").trim().split(/\s+/)[0];
      if (fam && fam.length >= 4) needles.push({ s: fam, what: `подписант ${c.short_name}` });
    }
  }
  const hardcoded: TemplateAnalysis["hardcoded"] = [];
  const mapped = new Set(Object.keys(t.mapping.cells || {}).map((k) => k.split("!")[1]));
  for (const c of cells) {
    if (mapped.has(c.ref)) continue;
    const plain = c.text.replace(/\{\{[^}]*\}\}/g, " ");
    const hit = needles.find((n) => plain.includes(n.s));
    if (hit) hardcoded.push({ ref: c.ref, text: c.text.slice(0, 120), what: hit.what });
  }
  return { docType, used: [...used].sort(), unknown, missingExpected, foreignItemVars, hardcoded, itemRow: t.mapping.items?.row ?? null };
}
