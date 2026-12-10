import { api } from "@/server/http";
import { disconnect } from "@/server/google/oauth";

export const POST = api(async (_req, { user }) => {
  await disconnect(user.id);
  return { ok: true };
});
