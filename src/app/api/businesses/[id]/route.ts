import { api, body } from "@/server/http";
import { saveBusiness } from "@/server/orders";

export const PUT = api(async (req, { params, user }) => saveBusiness(params.id, await body(req), user.id));
