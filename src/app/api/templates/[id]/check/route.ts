import { api } from "@/server/http";
import { analyzeTemplate } from "@/server/docChecks";

/** Template editor: variables of the document type, unknown variables, hard-coded requisites. */
export const GET = api(async (req, { params }) => {
  const v = req.nextUrl.searchParams.get("version");
  return analyzeTemplate(params.id, v ? Number(v) : undefined);
});
