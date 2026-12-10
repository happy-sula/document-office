import { api } from "@/server/http";
import { q } from "@/server/db";

export const GET = api(async () =>
  q(`SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.at, u.email FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.at DESC LIMIT 300`),
);
