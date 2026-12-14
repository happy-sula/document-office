import { api, body } from "@/server/http";
import { updateMeta } from "@/server/documents";

/** Rename the document / change its comment (no new PDF, number and requisites unchanged). */
export const PATCH = api(async (req, { params, user }) => updateMeta(params.id, await body(req), user.id));
