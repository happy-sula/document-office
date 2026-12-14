import { api, body } from "@/server/http";
import { updateUserAs } from "@/server/users";

/** Every user may change their own name and email (role and blocking are not accepted here). */
export const PATCH = api(async (req, { user }) => {
  const b = await body<{ name?: string; email?: string }>(req);
  return updateUserAs(user, user.id, { name: b?.name, email: b?.email });
});
