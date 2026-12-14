import { api, body } from "@/server/http";
import { createUserAs, listUsers } from "@/server/users";

export const GET = api(async () => listUsers());
export const POST = api(async (req, { user }) => createUserAs(user, await body(req)));
