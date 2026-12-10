import { api, body } from "@/server/http";
import { reviseDocument } from "@/server/documents";
import { pushDocument } from "@/server/google/sync";

export const POST = api(async (req, { params, user }) => {
  const b = await body<{ data: unknown; reason: string }>(req);
  const r = await reviseDocument(params.id, b.data, String(b.reason || ""), user.id);
  const drive = await pushDocument(params.id, user.id);
  return { ...r, drive };
});
