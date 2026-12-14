/**
 * User management. Users are never deleted (their actions stay in the journal): they are blocked instead.
 * Rules (checked here, on the server):
 *  - the owner manages everybody, incl. other owners and administrators;
 *  - an administrator manages only managers and employees and can assign only those roles;
 *  - nobody can block themselves or change their own role;
 *  - the last active owner cannot be blocked or demoted.
 */
import crypto from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "pg";
import { q, q1, tx } from "./db";
import { audit } from "./audit";
import { HttpError, notFound } from "./http";
import { hashPassword } from "./auth";
import { ROLE_IDS, RANK, roleLabel } from "./permissions";

type Actor = { id: string; role: string };
type Target = { id: string; email: string; name: string; role: string; active: boolean };

const email = z
  .string()
  .trim()
  .toLowerCase()
  .email("Некорректный email")
  .max(200);
const name = z.string().trim().min(1, "Укажите имя").max(100);
const password = z.string().min(8, "Пароль не короче 8 символов").max(200);

export const createSchema = z.object({ email, name, password, role: z.enum(ROLE_IDS).default("employee") });
export const updateSchema = z.object({ email: email.optional(), name: name.optional(), role: z.enum(ROLE_IDS).optional(), active: z.boolean().optional() });

const PRIVILEGED = ["owner", "admin"];

function assertCanAssign(actor: Actor, role: string) {
  if (actor.role === "owner") return;
  if (PRIVILEGED.includes(role)) throw new HttpError(403, `Роль «${roleLabel(role)}» может назначить только владелец`);
  if ((RANK[role] || 0) > (RANK[actor.role] || 0)) throw new HttpError(403, "Нельзя назначить роль выше своей");
}

function assertCanManage(actor: Actor, t: Target) {
  if (actor.role === "owner") return;
  if (PRIVILEGED.includes(t.role)) throw new HttpError(403, "Владельцев и администраторов изменяет только владелец");
}

async function emailTaken(e: string, exceptId: string | null, c?: PoolClient) {
  const r = await q1("SELECT 1 FROM users WHERE lower(email)=lower($1) AND ($2::uuid IS NULL OR id<>$2)", [e, exceptId], c);
  return Boolean(r);
}

async function lockTarget(id: string, c: PoolClient) {
  const t = await q1<Target>("SELECT id, email, name, role, active FROM users WHERE id=$1 FOR UPDATE", [id], c);
  if (!t) throw notFound("Пользователь не найден");
  return t;
}

export async function listUsers() {
  return q(
    `SELECT u.id, u.email, u.name, u.role, u.active, u.created_at, u.last_seen_at,
            (SELECT count(*)::int FROM sessions s WHERE s.user_id=u.id AND s.expires_at > now()) AS sessions
     FROM users u ORDER BY u.created_at`,
  );
}

export async function createUserAs(actor: Actor, raw: unknown) {
  const d = createSchema.parse(raw);
  assertCanAssign(actor, d.role);
  return tx(async (c) => {
    if (await emailTaken(d.email, null, c)) throw new HttpError(409, "Пользователь с таким email уже есть");
    const u = await q1<{ id: string }>("INSERT INTO users(email,name,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id", [d.email, d.name, await hashPassword(d.password), d.role], c);
    await audit(actor.id, "user.create", "user", u!.id, { email: d.email, role: d.role }, c);
    return u!;
  });
}

export async function updateUserAs(actor: Actor, id: string, raw: unknown) {
  const d = updateSchema.parse(raw);
  return tx(async (c) => {
    const t = await lockTarget(id, c);
    const self = t.id === actor.id;
    if (!self) assertCanManage(actor, t);
    if (d.role && d.role !== t.role) {
      if (self) throw new HttpError(400, "Нельзя изменить свою собственную роль");
      assertCanAssign(actor, d.role);
    }
    if (d.active === false && self) throw new HttpError(400, "Нельзя заблокировать самого себя");
    const losesOwner = t.role === "owner" && t.active && ((d.role && d.role !== "owner") || d.active === false);
    if (losesOwner) {
      const others = await q1<{ n: number }>("SELECT count(*)::int n FROM users WHERE role='owner' AND active AND id<>$1", [t.id], c);
      if (!others?.n) throw new HttpError(400, "Это последний владелец: его нельзя заблокировать или лишить роли владельца");
    }
    if (d.email && d.email !== t.email.toLowerCase() && (await emailTaken(d.email, t.id, c))) throw new HttpError(409, "Этот email уже занят другим пользователем");
    await q(
      "UPDATE users SET email=coalesce($2,email), name=coalesce($3,name), role=coalesce($4,role), active=coalesce($5,active), updated_at=now() WHERE id=$1",
      [t.id, d.email ?? null, d.name ?? null, d.role ?? null, d.active ?? null],
      c,
    );
    // blocking or a role change ends the user's sessions, so the new rights apply immediately
    if (d.active === false || (d.role && d.role !== t.role)) await q("DELETE FROM sessions WHERE user_id=$1", [t.id], c);
    const changes: Record<string, unknown> = {};
    for (const k of ["email", "name", "role", "active"] as const) if (d[k] !== undefined && d[k] !== t[k]) changes[k] = { from: t[k], to: d[k] };
    const action = d.active === false ? "user.block" : d.active === true && !t.active ? "user.unblock" : "user.update";
    await audit(actor.id, action, "user", t.id, changes, c);
    return { ok: true };
  });
}

/** Admin password reset. Without an explicit password a random one is generated and returned ONCE. */
export async function resetPasswordAs(actor: Actor, id: string, raw: unknown) {
  const given = z.object({ password: password.optional() }).parse(raw ?? {});
  return tx(async (c) => {
    const t = await lockTarget(id, c);
    if (t.id !== actor.id) assertCanManage(actor, t);
    const pw = given.password || generatePassword();
    await q("UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1", [t.id, await hashPassword(pw)], c);
    await q("DELETE FROM sessions WHERE user_id=$1", [t.id], c);
    await audit(actor.id, "user.password_reset", "user", t.id, {}, c);
    return { ok: true, password: given.password ? undefined : pw };
  });
}

export async function revokeSessionsAs(actor: Actor & { sessionId?: string }, id: string) {
  return tx(async (c) => {
    const t = await lockTarget(id, c);
    if (t.id !== actor.id) assertCanManage(actor, t);
    const r = await q("DELETE FROM sessions WHERE user_id=$1 AND ($2::uuid IS NULL OR id<>$2) RETURNING id", [t.id, t.id === actor.id ? actor.sessionId ?? null : null], c);
    await audit(actor.id, "user.sessions_revoke", "user", t.id, { count: r.length }, c);
    return { ok: true, revoked: r.length };
  });
}

export function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(12);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
