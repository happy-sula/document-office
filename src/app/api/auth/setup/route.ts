import { NextResponse } from "next/server";
import { z } from "zod";
import { api, body, clientIp, HttpError } from "@/server/http";
import { createSession, createUser, sessionCookie, usersCount } from "@/server/auth";
import { audit } from "@/server/audit";

const schema = z.object({ email: z.string().trim().email("Некорректный email"), name: z.string().trim().min(1).max(100), password: z.string().min(8, "Пароль не короче 8 символов").max(200) });

export const POST = api(async (req) => {
  if ((await usersCount()) > 0) throw new HttpError(403, "Администратор уже создан");
  const d = schema.parse(await body(req));
  const u = await createUser(d.email, d.name, d.password, "admin");
  await audit(u!.id, "user.setup", "user", u!.id);
  const s = await createSession(u!.id, clientIp(req), req.headers.get("user-agent") || "");
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie(s.token, s.maxAge));
  return res;
}, { public: true });
