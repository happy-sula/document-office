import { api, body } from "@/server/http";
import { setOrderStatus } from "@/server/orders";

export const POST = api(async (req, { params, user }) => {
  const b = await body<{ status?: string; note?: string }>(req);
  return setOrderStatus(params.id, String(b.status || ""), String(b.note || ""), user.id);
});
