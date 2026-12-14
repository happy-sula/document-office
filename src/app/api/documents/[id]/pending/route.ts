import { api, body } from "@/server/http";
import { discardPending, savePending } from "@/server/documents";

/** Save edits of a final document without generating a new version yet. */
export const PUT = api(async (req, { params, user }) => savePending(params.id, await body(req), user.id));
/** Discard saved edits. */
export const DELETE = api(async (_req, { params, user }) => discardPending(params.id, user.id));
