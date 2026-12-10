import { api, bad } from "@/server/http";
import { createTemplate, listTemplates } from "@/server/templatesService";

export const GET = api(async (req) => {
  const sp = req.nextUrl.searchParams;
  return listTemplates({ company_id: sp.get("company_id"), doc_type: sp.get("doc_type"), includeArchived: sp.get("all") === "1" });
});

export const POST = api(async (req, { user }) => {
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw bad("Файл не передан");
  const buf = Buffer.from(await f.arrayBuffer());
  return createTemplate({
    buf,
    filename: f.name,
    meta: {
      name: String(form.get("name") || f.name.replace(/\.[^.]+$/, "")),
      doc_type: String(form.get("doc_type") || ""),
      company_id: form.get("company_id") ? String(form.get("company_id")) : null,
      is_default: form.get("is_default") === "true",
    },
    userId: user.id,
  });
});
