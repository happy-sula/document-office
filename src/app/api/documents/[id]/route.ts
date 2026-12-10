import { api, body } from "@/server/http";
import { deleteDraft, getDocument, saveDraft } from "@/server/documents";

export const GET = api(async (_req, { params }) => getDocument(params.id));
export const PUT = api(async (req, { params, user }) => saveDraft(params.id, await body(req), user.id));
export const DELETE = api(async (_req, { params, user }) => {
  await deleteDraft(params.id, user.id);
  return { ok: true };
});
