import { api, body } from "@/server/http";
import { setStatus } from "@/server/documents";
import { upsertRegistryRow } from "@/server/google/sheets";
import { q1 } from "@/server/db";

export const POST = api(async (req, { params, user }) => {
  const r = await setStatus(params.id, await body(req), user.id);
  let registry: unknown = null;
  const d = await q1<{ source: string; status: string }>("SELECT source, status FROM documents WHERE id=$1", [params.id]);
  if (d?.source === "site" && d.status !== "draft") {
    try {
      registry = await upsertRegistryRow(params.id);
    } catch (e) {
      registry = { error: (e as Error).message };
    }
  }
  return { ...r, registry };
});
