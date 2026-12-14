import { api, body } from "@/server/http";
import { resetPasswordAs } from "@/server/users";

/** Reset the password. Body {password?}; without it a temporary password is generated and returned once. */
export const POST = api(async (req, { params, user }) => resetPasswordAs(user, params.id, await body(req).catch(() => ({}))));
