import { api, body } from "@/server/http";
import { cancelPayment } from "@/server/finance";

/** Payments are not deleted — PATCH {cancel_reason} cancels with a reason. */
export const PATCH = api(async (req, { params, user }) => cancelPayment(params.id, String((await body<{ cancel_reason?: string }>(req)).cancel_reason || ""), user.id));
