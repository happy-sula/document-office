import { api, body } from "@/server/http";
import { getTemplate, updateTemplate } from "@/server/templatesService";

export const GET = api(async (_req, { params }) => getTemplate(params.id));
export const PUT = api(async (req, { params, user }) => updateTemplate(params.id, await body(req), user.id));
