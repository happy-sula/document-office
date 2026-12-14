import { api, body } from "@/server/http";
import { listPayments, registerPayment, resetPayments, setManualPaid } from "@/server/finance";

export const GET = api(async (_req, { params }) => listPayments({ document_id: params.id }));
/** Register a payment: {amount, paid_at, method?, reference?, note?, kind?}. */
export const POST = api(async (req, { params, user }) => registerPayment({ ...(await body<object>(req)), document_id: params.id }, user.id));
/** Manual confirmation without a registered payment: {confirm: boolean, reason}. */
export const PUT = api(async (req, { params, user }) => {
  const b = await body<{ confirm?: boolean; reason?: string }>(req);
  return setManualPaid(params.id, Boolean(b.confirm), b.reason || "", user.id);
});
/** Back to "Не оплачено": {reason}. Payments are cancelled (kept in history), never deleted. */
export const DELETE = api(async (req, { params, user }) => {
  const b = await body<{ reason?: string }>(req).catch(() => ({}) as { reason?: string });
  return resetPayments(params.id, b?.reason || "", user.id);
});
