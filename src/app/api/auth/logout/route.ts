import { NextResponse } from "next/server";
import { api } from "@/server/http";
import { destroySession, SESSION_COOKIE } from "@/server/auth";

export const POST = api(async (_req, { user }) => {
  await destroySession(user.sessionId);
  const res = NextResponse.json({ ok: true });
  res.cookies.set({ name: SESSION_COOKIE, value: "", maxAge: 0, path: "/" });
  return res;
});
