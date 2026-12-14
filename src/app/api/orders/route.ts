import { api, body } from "@/server/http";
import { createOrder, listOrders } from "@/server/orders";

export const GET = api(async (req) => listOrders(Object.fromEntries(req.nextUrl.searchParams.entries())));
export const POST = api(async (req, { user }) => createOrder(await body(req), user.id));
