import { api } from "@/server/http";
import { q } from "@/server/db";

/** Journal of actions. Filters: ?entity=&entity_id=&user=&action=&limit= */
export const GET = api(async (req) => {
  const sp = req.nextUrl.searchParams;
  const where: string[] = [];
  const p: unknown[] = [];
  if (sp.get("entity")) where.push(`a.entity=$${p.push(sp.get("entity"))}`);
  if (sp.get("entity_id")) where.push(`a.entity_id=$${p.push(sp.get("entity_id"))}`);
  if (sp.get("user")) where.push(`u.email ILIKE $${p.push(`%${sp.get("user")}%`)}`);
  if (sp.get("action")) where.push(`a.action ILIKE $${p.push(`%${sp.get("action")}%`)}`);
  const limit = Math.min(Number(sp.get("limit")) || 300, 2000);
  return q(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.at, u.email, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.at DESC LIMIT ${limit}`,
    p,
  );
});
