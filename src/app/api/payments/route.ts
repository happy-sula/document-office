import { api, body } from "@/server/http";
import { registerPayment } from "@/server/finance";

export const POST = api(async (req, { user }) => registerPayment(await body(req), user.id));
