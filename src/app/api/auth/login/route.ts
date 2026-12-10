import { NextResponse } from "next/server";
import { z } from "zod";
import { api, body, clientIp, HttpError } from "@/server/http";
import { createSession, sessionCookie, tooManyAttempts, verifyLogin } from "@/server/auth";
import { audit } from "@/server/audit";

const schema = z.object({ email: z.string().trim().min(3).max(200), password: z.string().min(1).max(200) });

export const POST = api(async (req) => {
  const d = schema.parse(await body(req));
  const ip = clientIp(req);
  if (await tooManyAttempts(d.email, ip)) throw new HttpError(429, "Слишком много попыток. Подождите 15 минут.");
  const uid = await verifyLogin(d.email, d.password, ip);
  if (!uid) throw new HttpError(401, "Неверный email или пароль");
  const s = await createSession(uid, ip, req.headers.get("user-agent") || "");
  await audit(uid, "user.login", "user", uid, { ip });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie(s.token, s.maxAge));
  return res;
}, { public: true });
