"use client";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export async function apiFetch<T = unknown>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("x-requested-with", "DocumentOffice");
  let bodyInit = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    bodyInit = JSON.stringify(init.json);
  }
  const res = await fetch(url, { ...init, headers, body: bodyInit, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth")) {
    window.location.href = "/login";
  }
  const ct = res.headers.get("content-type") || "";
  if (!res.ok) {
    let msg = `Ошибка ${res.status}`;
    let details: unknown;
    if (ct.includes("json")) {
      const j = await res.json().catch(() => null);
      if (j?.error) msg = j.error;
      details = j?.details;
      if (Array.isArray(details) && details.length && typeof details[0] === "object") {
        msg += ": " + (details as { message: string; path?: string }[]).map((d) => d.message).join("; ");
      }
    }
    throw new ApiError(res.status, msg, details);
  }
  if (ct.includes("json")) return (await res.json()) as T;
  return (await res.blob()) as unknown as T;
}

export function fmtMoney(v: string | number | null | undefined, cur = true): string {
  const n = Number(v || 0);
  const s = n.toLocaleString("ru-RU", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return cur ? `${s} ₸` : s;
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}

export function todayAlmaty(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function downloadUrl(fileId: string, inline = false) {
  return `/api/files/${fileId}${inline ? "?inline=1" : ""}`;
}
