import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { getSessionUser, type SessionUser } from "./auth";
import { canAccess, roleLabel, requiredRole, loadPermissions } from "./permissions";

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const bad = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const notFound = (msg = "Не найдено") => new HttpError(404, msg);

type Ctx = { params: Promise<Record<string, string>> };
type Handler = (req: NextRequest, ctx: { params: Record<string, string>; user: SessionUser }) => Promise<Response | unknown>;

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    // Non-browser clients (no Origin) must send the explicit header
    return req.headers.get("x-requested-with") === "DocumentOffice";
  }
  try {
    const o = new URL(origin);
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    return o.host === host;
  } catch {
    return false;
  }
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof HttpError) return NextResponse.json({ error: e.message, details: e.details }, { status: e.status });
  if (e instanceof ZodError) {
    return NextResponse.json(
      { error: "Проверьте заполнение полей", details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const pgCode = (e as { code?: string })?.code;
  if (pgCode === "23505") return NextResponse.json({ error: "Такая запись уже существует (дубликат)" }, { status: 409 });
  console.error(e);
  return NextResponse.json({ error: "Внутренняя ошибка сервера", details: process.env.NODE_ENV === "production" ? undefined : (e as Error)?.message }, { status: 500 });
}

/** Wrap an authenticated API handler: session check, CSRF/origin check, error mapping. */
export function api(handler: Handler, opts: { public?: boolean } = {}) {
  return async (req: NextRequest, ctx: Ctx) => {
    try {
      const params = ctx?.params ? await ctx.params : {};
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !sameOrigin(req)) {
        throw new HttpError(403, "Запрос отклонён (проверка источника)");
      }
      let user = await getSessionUser(req);
      if (!user && !opts.public) throw new HttpError(401, "Требуется вход");
      if (user && !opts.public) {
        const perms = await loadPermissions();
        if (!canAccess(user.role, req.method, req.nextUrl.pathname, perms)) {
          throw new HttpError(403, `Недостаточно прав: это действие доступно роли «${roleLabel(requiredRole(req.method, req.nextUrl.pathname, perms))}» и выше`);
        }
      }
      if (!user) user = null as unknown as SessionUser;
      const r = await handler(req, { params, user });
      if (r instanceof Response) return r;
      return NextResponse.json(r ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export async function body<T = unknown>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw bad("Некорректный JSON");
  }
}

export function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
}

export function contentDisposition(filename: string, inline = false) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
