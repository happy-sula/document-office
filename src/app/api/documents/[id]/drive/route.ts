import { api } from "@/server/http";
import { pushDocument } from "@/server/google/sync";

export const POST = api(async (_req, { params, user }) => pushDocument(params.id, user.id));
