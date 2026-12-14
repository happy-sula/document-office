import { api, body, bad } from "@/server/http";
import { linkDocument, unlinkDocument } from "@/server/orders";

export const POST = api(async (req, { params, user }) => linkDocument(params.id, String((await body<{ document_id?: string }>(req)).document_id || ""), user.id));
export const DELETE = api(async (req, { params, user }) => {
  const id = req.nextUrl.searchParams.get("document_id");
  if (!id) throw bad("document_id");
  return unlinkDocument(params.id, id, user.id);
});
