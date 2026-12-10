import { NextResponse } from "next/server";
import { q } from "@/server/db";
import { pdfEngine } from "@/server/pdf";

export async function GET() {
  try {
    await q("SELECT 1");
    return NextResponse.json({ ok: true, db: "ok", pdf: await pdfEngine() });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ ok: false, error: "database unavailable" }, { status: 500 });
  }
}
