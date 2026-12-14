import { api, body } from "@/server/http";
import { createEsfRecord, esfHistory, prepareEsf, updateEsfRecord } from "@/server/esf";

/** GET: prepared data + check (?history=1 → records and history). POST: freeze data as an ESF record. PATCH: record status from IS ESF. */
export const GET = api(async (req, { params }) => (req.nextUrl.searchParams.get("history") ? esfHistory(params.id) : prepareEsf(params.id)));
export const POST = api(async (_req, { params, user }) => createEsfRecord(params.id, user.id));
export const PATCH = api(async (req, { params, user }) => {
  const b = await body<{ record_id: string }>(req);
  return updateEsfRecord(params.id, b.record_id, b, user.id);
});
