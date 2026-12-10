import { NextResponse } from "next/server";
import { api } from "@/server/http";
import { finishAuth } from "@/server/google/oauth";
import { env } from "@/server/env";

export const GET = api(async (req, { user }) => {
  const sp = req.nextUrl.searchParams;
  const back = (q: string) => NextResponse.redirect(`${env.appUrl}/drive?${q}`);
  if (!user) return NextResponse.redirect(`${env.appUrl}/login`);
  if (sp.get("error")) return back(`error=${encodeURIComponent(sp.get("error") === "access_denied" ? "Доступ не предоставлен" : sp.get("error")!)}`);
  try {
    await finishAuth(sp.get("code") || "", sp.get("state") || "", user.id);
    return back("connected=1");
  } catch (e) {
    return back(`error=${encodeURIComponent((e as Error).message)}`);
  }
}, { public: true });
