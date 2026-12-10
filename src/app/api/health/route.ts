import { NextResponse } from "next/server";
import { q } from "@/server/db";
import { libreOfficeAvailable } from "@/server/pdf";

export async function GET() {
  try {
    await q("SELECT 1");
    const lo = await libreOfficeAvailable();
    return NextResponse.json({ ok: true, db: "ok", libreoffice: lo ? "ok" : "missing" });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
