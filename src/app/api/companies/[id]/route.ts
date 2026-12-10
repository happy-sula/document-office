import { api, body } from "@/server/http";
import { getCompany, updateCompany } from "@/server/companies";

export const GET = api(async (_req, { params }) => getCompany(params.id));
export const PUT = api(async (req, { params, user }) => updateCompany(params.id, await body(req), user.id));
