import { q, type Queryable } from "./db";

export async function audit(
  userId: string | null | undefined,
  action: string,
  entity = "",
  entityId = "",
  details: Record<string, unknown> = {},
  client?: Queryable,
) {
  await q("INSERT INTO audit_log(user_id, action, entity, entity_id, details) VALUES ($1,$2,$3,$4,$5)", [userId ?? null, action, entity, entityId, details], client);
}

export async function docEvent(documentId: string, userId: string | null | undefined, action: string, details: Record<string, unknown> = {}, client?: Queryable) {
  await q("INSERT INTO document_events(document_id, user_id, action, details) VALUES ($1,$2,$3,$4)", [documentId, userId ?? null, action, details], client);
}
