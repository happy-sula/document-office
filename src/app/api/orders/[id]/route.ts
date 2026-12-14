import { api, body } from "@/server/http";
import { getOrder, updateOrder } from "@/server/orders";

export const GET = api(async (_req, { params }) => getOrder(params.id));
export const PUT = api(async (req, { params, user }) => updateOrder(params.id, await body(req), user.id));
