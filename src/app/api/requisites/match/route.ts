import { api, bad } from "@/server/http";
import { q } from "@/server/db";

/** Existing client / company with this ИИН/БИН — to offer an update instead of creating a duplicate. */
export const GET = api(async (req) => {
  const bin = req.nextUrl.searchParams.get("bin") || "";
  const kind = req.nextUrl.searchParams.get("kind") === "company" ? "company" : "client";
  if (!/^\d{12}$/.test(bin)) throw bad("ИИН/БИН — 12 цифр");
  if (kind === "company") return q("SELECT id, short_name AS name, full_name, bin FROM companies WHERE bin=$1 ORDER BY archived, short_name", [bin]);
  return q("SELECT * FROM clients WHERE bin=$1 ORDER BY name", [bin]);
});
