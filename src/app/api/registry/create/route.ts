import { z } from "zod";
import { api, body } from "@/server/http";
import { createRegistry } from "@/server/google/sheets";

const schema = z.object({ folder_id: z.string().min(5), confirm: z.literal(true) });
export const POST = api(async (req, { user }) => {
  const d = schema.parse(await body(req));
  return createRegistry(d.folder_id, user.id);
});
