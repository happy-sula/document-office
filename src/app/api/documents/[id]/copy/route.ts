import { api, body } from "@/server/http";
import { copyDocument } from "@/server/documents";

export const POST = api(async (req, { params, user }) => {
  const b = (await body<{ target_type?: string }>(req).catch(() => ({}))) as { target_type?: string };
  return copyDocument(params.id, user.id, b.target_type);
});
