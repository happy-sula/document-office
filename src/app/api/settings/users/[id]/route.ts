import { api, body } from "@/server/http";
import { updateUserAs } from "@/server/users";

/** Change name / email / role, block / unblock. Users are never deleted. */
export const PATCH = api(async (req, { params, user }) => updateUserAs(user, params.id, await body(req)));
