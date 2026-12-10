import { api, notFound } from "@/server/http";
import { q1 } from "@/server/db";
import { resolveTarget } from "@/server/google/sync";
import { getConnection } from "@/server/google/oauth";
import { peekNumber } from "@/server/numbering";

/** Where would this document be saved in Drive (dry run, creates nothing). */
export const GET = api(async (req, { params }) => {
  const sp = req.nextUrl.searchParams;
  let doc: { company_id: string; doc_type: string; number: string; doc_date: string; client_name: string } | null = null;
  if (params.id === "new") {
    const date = sp.get("date") || new Date().toISOString().slice(0, 10);
    const company_id = sp.get("company_id") || "";
    const doc_type = sp.get("doc_type") || "";
    doc = { company_id, doc_type, number: sp.get("number") || (await peekNumber(company_id, doc_type, Number(date.slice(0, 4)))), doc_date: date, client_name: sp.get("client") || "" };
  } else {
    doc = await q1("SELECT company_id, doc_type, number, doc_date, client_name FROM documents WHERE id=$1", [params.id]);
    if (!doc) throw notFound();
  }
  const conn = await getConnection();
  if (conn.status !== "connected") return { ok: false, reason: "Google Drive не подключён — документ будет сохранён на сайте, в Drive его можно отправить позже" };
  return resolveTarget(doc, true);
});
