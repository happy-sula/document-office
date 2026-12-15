import { api, body, bad, contentDisposition } from "@/server/http";
import { draftSchema } from "@/server/documents";
import { buildContext } from "@/server/context";
import { renderTemplate } from "@/server/templatesService";
import { draftData } from "@/server/docChecks";
import { q1 } from "@/server/db";

/** Preview an unsaved document as PDF (number is only peeked, nothing is reserved or stored).
 *  Same renderer and PDF settings as the final document. */
export const POST = api(async (req) => {
  const input = draftSchema.parse(await body(req));
  if (!input.template_id) throw bad("Выберите шаблон");
  const t = await q1<{ company_id: string | null; doc_type: string }>("SELECT company_id, doc_type FROM templates WHERE id=$1", [input.template_id]);
  if (!t) throw bad("Шаблон не найден");
  if (t.company_id && t.company_id !== input.company_id) throw bad("Этот шаблон принадлежит другой компании");
  if (t.doc_type !== input.doc_type) throw bad("Шаблон предназначен для другого типа документа");
  const { data, number } = await draftData(input).catch((e: Error) => {
    throw bad(e.message);
  });
  const ctx = buildContext({ docType: input.doc_type, number, date: input.date, data });
  const r = await renderTemplate(input.template_id, undefined, ctx);
  return new Response(new Uint8Array(r.pdf!), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition("preview.pdf", true), "Cache-Control": "no-store" } });
});
