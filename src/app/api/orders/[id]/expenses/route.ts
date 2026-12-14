import { api, body } from "@/server/http";
import { addExpense } from "@/server/orders";

export const POST = api(async (req, { params, user }) => addExpense(params.id, await body(req), user.id));
