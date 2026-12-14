import { z } from "zod";
import { api, body, HttpError, notFound } from "@/server/http";
import { q, q1, tx } from "@/server/db";
import { audit } from "@/server/audit";
import { ROLE_IDS } from "@/server/permissions";

const schema = z.object({ role: z.enum(ROLE_IDS).optional(), active: z.boolean().optional(), name: z.string().trim().min(1).max(100).optional() });

/** Change role / block / unblock. Users are never deleted (their actions stay in the journal). */
export const PATCH = api(async (req, { params, user }) => {
  const d = schema.parse(await body(req));
  return tx(async (c) => {
    const t = await q1<{ id: string; role: string; active: boolean }>("SELECT id, role, active FROM users WHERE id=$1 FOR UPDATE", [params.id], c);
    if (!t) throw notFound("Пользователь не найден");
    const touchesPrivileged = ["owner", "admin"].includes(t.role) || ["owner", "admin"].includes(d.role || "");
    if (touchesPrivileged && user.role !== "owner") throw new HttpError(403, "Владельцев и администраторов меняет только владелец");
    if (t.id === user.id && (d.active === false || (d.role && d.role !== t.role))) throw new HttpError(400, "Нельзя заблокировать себя или изменить свою роль");
    if (t.role === "owner" && (d.active === false || (d.role && d.role !== "owner"))) {
      const owners = await q1<{ n: number }>("SELECT count(*)::int n FROM users WHERE role='owner' AND active AND id<>$1", [t.id], c);
      if (!owners?.n) throw new HttpError(400, "В системе должен остаться хотя бы один активный владелец");
    }
    await q("UPDATE users SET role=coalesce($2,role), active=coalesce($3,active), name=coalesce($4,name) WHERE id=$1", [t.id, d.role ?? null, d.active ?? null, d.name ?? null], c);
    if (d.active === false) await q("DELETE FROM sessions WHERE user_id=$1", [t.id], c);
    await audit(user.id, "user.update", "user", t.id, { from: { role: t.role, active: t.active }, to: d }, c);
    return { ok: true };
  });
});
