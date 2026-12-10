import { api, body } from "@/server/http";
import { createCompany, listCompanies } from "@/server/companies";

export const GET = api(async (req) => listCompanies(req.nextUrl.searchParams.get("all") === "1"));
export const POST = api(async (req, { user }) => createCompany(await body(req), user.id));
