import type { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { q, q1 } from "./db";
import { randomToken, sha256 } from "./crypto";
import { env } from "./env";

export const SESSION_COOKIE = "do_session";
const SESSION_DAYS = 14;
let dummyHash: string | undefined;

export type SessionUser = { id: string; email: string; name: string; role: string; sessionId: string };

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 12);
}

export async function usersCount(): Promise<number> {
  const r = await q1<{ n: string }>("SELECT count(*)::text n FROM users");
  return Number(r?.n || 0);
}

export async function createUser(email: string, name: string, password: string, role = "owner") {
  if (password.length < 8) throw new Error("Пароль должен быть не короче 8 символов");
  const hash = await hashPassword(password);
  return q1<{ id: string }>("INSERT INTO users(email,name,password_hash,role) VALUES (lower($1),$2,$3,$4) RETURNING id", [email.trim(), name, hash, role]);
}

export async function tooManyAttempts(email: string, ip: string): Promise<boolean> {
  const r = await q1<{ n: string }>(
    "SELECT count(*)::text n FROM login_attempts WHERE ok=false AND at > now() - interval '15 minutes' AND (lower(email)=lower($1) OR ip=$2)",
    [email, ip],
  );
  return Number(r?.n || 0) >= 10;
}

export async function verifyLogin(email: string, password: string, ip: string) {
  const u = await q1<{ id: string; password_hash: string }>("SELECT id, password_hash FROM users WHERE email=lower($1) AND active", [email.trim()]);
  // constant-ish time even when user missing
  dummyHash ??= bcrypt.hashSync("dummy-password", 12);
  const ok = u ? await bcrypt.compare(password, u.password_hash) : (await bcrypt.compare(password, dummyHash), false);
  await q("INSERT INTO login_attempts(email, ip, ok) VALUES ($1,$2,$3)", [email, ip, ok]);
  return ok && u ? u.id : null;
}

export async function createSession(userId: string, ip: string, ua: string) {
  const token = randomToken(32);
  const csrf = randomToken(16);
  await q(
    `INSERT INTO sessions(user_id, token_hash, csrf_token, expires_at, ip, user_agent) VALUES ($1,$2,$3, now() + interval '${SESSION_DAYS} days', $4, $5)`,
    [userId, sha256(token), csrf, ip, ua.slice(0, 300)],
  );
  return { token, maxAge: SESSION_DAYS * 86400 };
}

export function sessionCookie(token: string, maxAge: number) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: env.secureCookies,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export async function getSessionUser(req: NextRequest): Promise<SessionUser | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const r = await q1<SessionUser>(
    `SELECT u.id, u.email, u.name, u.role, s.id AS "sessionId" FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at > now() AND u.active`,
    [sha256(token)],
  );
  // last activity (written at most every 5 minutes)
  if (r) await q("UPDATE users SET last_seen_at=now() WHERE id=$1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '5 minutes')", [r.id]).catch(() => {});
  return r;
}

export async function destroySession(sessionId: string) {
  await q("DELETE FROM sessions WHERE id=$1", [sessionId]);
}
