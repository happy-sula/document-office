import { z } from "zod";
import bcrypt from "bcryptjs";
import { api, body, HttpError } from "@/server/http";
import { q, q1 } from "@/server/db";
import { hashPassword } from "@/server/auth";
import { audit } from "@/server/audit";

const schema = z.object({ current: z.string().min(1), next: z.string().min(8, "Новый пароль не короче 8 символов").max(200) });
export const POST = api(async (req, { user }) => {
  const d = schema.parse(await body(req));
  const u = await q1<{ password_hash: string }>("SELECT password_hash FROM users WHERE id=$1", [user.id]);
  if (!u || !(await bcrypt.compare(d.current, u.password_hash))) throw new HttpError(400, "Текущий пароль неверен");
  await q("UPDATE users SET password_hash=$2 WHERE id=$1", [user.id, await hashPassword(d.next)]);
  await q("DELETE FROM sessions WHERE user_id=$1 AND id<>$2", [user.id, user.sessionId]);
  await audit(user.id, "user.password", "user", user.id);
  return { ok: true };
});
