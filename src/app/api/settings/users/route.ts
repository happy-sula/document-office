import { z } from "zod";
import { api, body, HttpError } from "@/server/http";
import { q } from "@/server/db";
import { createUser } from "@/server/auth";
import { audit } from "@/server/audit";
import { ROLE_IDS } from "@/server/permissions";

export const GET = api(async () => q("SELECT id, email, name, role, active, created_at FROM users ORDER BY created_at"));

const schema = z.object({ email: z.string().trim().email(), name: z.string().trim().min(1).max(100), password: z.string().min(8).max(200), role: z.enum(ROLE_IDS).default("employee") });
export const POST = api(async (req, { user }) => {
  const d = schema.parse(await body(req));
  if (d.role === "owner" && user.role !== "owner") throw new HttpError(403, "Назначить владельца может только владелец");
  if (d.role === "admin" && user.role !== "owner") throw new HttpError(403, "Администратора может добавить только владелец");
  const u = await createUser(d.email, d.name, d.password, d.role);
  await audit(user.id, "user.create", "user", u!.id, { email: d.email, role: d.role });
  return u;
});
