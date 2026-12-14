import { api, body } from "@/server/http";
import { deleteClient, getCounterpartyCard, setClientArchived, updateClient } from "@/server/clients";

export const GET = api(async (_req, { params }) => getCounterpartyCard(params.id));
export const PUT = api(async (req, { params, user }) => updateClient(params.id, await body(req), user.id));
export const PATCH = api(async (req, { params, user }) => setClientArchived(params.id, Boolean((await body<{ archived?: boolean }>(req)).archived), user.id));
export const DELETE = api(async (_req, { params, user }) => {
  await deleteClient(params.id, user.id);
  return { ok: true };
});
