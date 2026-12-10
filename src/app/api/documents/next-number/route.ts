import { api, bad } from "@/server/http";
import { peekNumber } from "@/server/documents";
import { todayAlmaty } from "@/server/dates";

export const GET = api(async (req) => {
  const sp = req.nextUrl.searchParams;
  const company = sp.get("company_id");
  const type = sp.get("doc_type");
  if (!company || !type) throw bad("company_id и doc_type обязательны");
  const date = sp.get("date") || todayAlmaty();
  return { number: await peekNumber(company, type, Number(date.slice(0, 4))) };
});
