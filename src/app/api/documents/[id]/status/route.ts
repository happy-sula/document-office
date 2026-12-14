import { api, body, HttpError } from "@/server/http";
import { can, loadPermissions } from "@/server/permissions";
import { setStatus } from "@/server/documents";
import { upsertRegistryRow } from "@/server/google/sheets";
import { q1 } from "@/server/db";

export const POST = api(async (req, { params, user }) => {
  const b = await body<{ status?: string }>(req);
  if (b?.status === "cancelled" && !can(user.role, "documents.cancel", await loadPermissions())) throw new HttpError(403, "Недостаточно прав для отмены документа");
  const r = await setStatus(params.id, b, user.id);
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
