import { z } from "zod";
import { api, body, HttpError } from "@/server/http";
import { q } from "@/server/db";
import { createUser } from "@/server/auth";
import { audit } from "@/server/audit";

export const GET = api(async () => q("SELECT id, email, name, role, created_at FROM users ORDER BY created_at"));

const schema = z.object({ email: z.string().trim().email(), name: z.string().trim().min(1).max(100), password: z.string().min(8).max(200), role: z.enum(["admin", "user"]).default("user") });
export const POST = api(async (req, { user }) => {
  if (user.role !== "admin") throw new HttpError(403, "Только администратор может добавлять пользователей");
  const d = schema.parse(await body(req));
  const u = await createUser(d.email, d.name, d.password, d.role);
  await audit(user.id, "user.create", "user", u!.id, { email: d.email });
  return u;
});
