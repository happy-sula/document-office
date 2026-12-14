import { api, body } from "@/server/http";
import { addAdjustment, cancelAdjustment } from "@/server/orders";

export const POST = api(async (req, { params, user }) => addAdjustment(params.id, await body(req), user.id));
export const PATCH = api(async (req, { params, user }) => {
  const b = await body<{ id?: string; cancel_reason?: string }>(req);
  return cancelAdjustment(params.id, String(b.id || ""), String(b.cancel_reason || ""), user.id);
});
