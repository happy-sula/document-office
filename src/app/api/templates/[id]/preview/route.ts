import { api, body, contentDisposition } from "@/server/http";
import { getTemplate, renderTemplate } from "@/server/templatesService";
import { sampleContext } from "@/server/sample";

/** Render the template with sample data (or with an unsaved mapping) to check the result. */
export const POST = api(async (req, { params }) => {
  const b = (await body<{ company_id?: string; version?: number }>(req).catch(() => ({}))) as { company_id?: string; version?: number };
  const t = await getTemplate(params.id);
  const ctx = await sampleContext((b.company_id || (t.company_id as string | null)) ?? null, String(t.doc_type));
  const r = await renderTemplate(params.id, b.version, ctx);
  return new Response(new Uint8Array(r.pdf!), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition("preview.pdf", true), "Cache-Control": "no-store" } });
});
