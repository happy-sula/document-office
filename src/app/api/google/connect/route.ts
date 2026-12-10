import { NextResponse } from "next/server";
import { api } from "@/server/http";
import { startAuth } from "@/server/google/oauth";

export const GET = api(async (_req, { user }) => NextResponse.redirect(await startAuth(user.id)));
