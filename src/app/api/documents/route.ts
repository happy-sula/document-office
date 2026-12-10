import { api, body } from "@/server/http";
import { listDocuments, saveDraft } from "@/server/documents";

export const GET = api(async (req) => listDocuments(Object.fromEntries(req.nextUrl.searchParams.entries())));
export const POST = api(async (req, { user }) => saveDraft(null, await body(req), user.id));
