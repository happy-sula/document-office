import { z } from "zod";
import { api, body } from "@/server/http";
import { connectRegistry, readRegistry } from "@/server/google/sheets";

export const GET = api(async () => (await readRegistry()) ?? { connected: false });

const schema = z.object({ spreadsheet_id: z.string().min(10), sheet: z.string().min(1) });
export const POST = api(async (req, { user }) => {
  const d = schema.parse(await body(req));
  return connectRegistry(d.spreadsheet_id, d.sheet, user.id);
});
