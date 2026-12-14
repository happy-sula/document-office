import { api, body } from "@/server/http";
import { listPayments, registerPayment } from "@/server/finance";

export const GET = api(async (_req, { params }) => listPayments({ order_id: params.id }));
export const POST = api(async (req, { params, user }) => registerPayment({ ...(await body<object>(req)), order_id: params.id }, user.id));
