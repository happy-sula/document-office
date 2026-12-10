import { api, body } from "@/server/http";
import { createClient, listClients } from "@/server/clients";

export const GET = api(async (req) => listClients(req.nextUrl.searchParams.get("q") || ""));
export const POST = api(async (req, { user }) => createClient(await body(req), user.id));
