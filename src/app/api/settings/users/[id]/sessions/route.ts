import { api } from "@/server/http";
import { revokeSessionsAs } from "@/server/users";

/** End all sessions of the user (they have to sign in again). */
export const DELETE = api(async (_req, { params, user }) => revokeSessionsAs(user, params.id));
