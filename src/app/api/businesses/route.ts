import { api, body } from "@/server/http";
import { listBusinesses, saveBusiness } from "@/server/orders";

export const GET = api(async () => listBusinesses());
export const POST = api(async (req, { user }) => saveBusiness(null, await body(req), user.id));
