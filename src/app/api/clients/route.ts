import { api, body } from "@/server/http";
import { createClient, listClients } from "@/server/clients";

export const GET = api(async (req) => {
  const sp = req.nextUrl.searchParams;
  return listClients(sp.get("q") || "", Math.min(Number(sp.get("limit")) || 300, 1000), sp.get("role") || "", sp.get("archived") === "1");
});
export const POST = api(async (req, { user }) => createClient(await body(req), user.id));
