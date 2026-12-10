import { api, body, bad, contentDisposition } from "@/server/http";
import { draftSchema } from "@/server/documents";
import { peekNumber } from "@/server/numbering";
import { buildContext, type CompanySnap } from "@/server/context";
import { renderTemplate } from "@/server/templatesService";
import { q1 } from "@/server/db";

/** Preview an unsaved document as PDF (number is only peeked, nothing is reserved or stored). */
export const POST = api(async (req) => {
  const input = draftSchema.parse(await body(req));
  if (!input.template_id) throw bad("Выберите шаблон");
  const t = await q1<{ company_id: string | null; doc_type: string }>("SELECT company_id, doc_type FROM templates WHERE id=$1", [input.template_id]);
  if (!t) throw bad("Шаблон не найден");
  if (t.company_id && t.company_id !== input.company_id) throw bad("Этот шаблон принадлежит другой компании");
  const company = await q1<CompanySnap>("SELECT *, vat_rate::text FROM companies WHERE id=$1", [input.company_id]);
  if (!company) throw bad("Компания не найдена");
  let client = input.client;
  if (input.client_id) {
    const cl = await q1<typeof client>("SELECT name, bin, address, phone, email, bank_name, bik, iik, director_name FROM clients WHERE id=$1", [input.client_id]);
    if (cl) client = { ...cl, ...Object.fromEntries(Object.entries(input.client).filter(([, v]) => v)) } as typeof client;
  }
  const number = input.number || (await peekNumber(input.company_id, input.doc_type, Number(input.date.slice(0, 4))));
  const ctx = buildContext({ docType: input.doc_type, number, date: input.date, data: { company, client, items: input.items, fields: input.fields, extra: input.extra } });
  const r = await renderTemplate(input.template_id, undefined, ctx);
  return new Response(new Uint8Array(r.pdf!), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition("preview.pdf", true), "Cache-Control": "no-store" } });
});
