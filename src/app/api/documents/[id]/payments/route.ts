import { api, body } from "@/server/http";
import { listPayments, registerPayment, setManualPaid } from "@/server/finance";

export const GET = api(async (_req, { params }) => listPayments({ document_id: params.id }));
export const POST = api(async (req, { params, user }) => registerPayment({ ...(await body<object>(req)), document_id: params.id, order_id: null }, user.id));
/** Manual confirmation of payment without a registered payment: {confirm: boolean, reason}. */
export const PUT = api(async (req, { params, user }) => {
  const b = await body<{ confirm?: boolean; reason?: string }>(req);
  return setManualPaid(params.id, Boolean(b.confirm), b.reason || "", user.id);
});
