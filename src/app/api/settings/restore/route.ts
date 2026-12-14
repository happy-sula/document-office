import { gunzipSync } from "node:zlib";
import { api, bad } from "@/server/http";
import { ensureMigrated, pool } from "@/server/db";
import { audit } from "@/server/audit";
import { restoreBackup, validateBackup } from "@/server/backup";

/**
 * Owner only. Additive restore: existing rows are never changed or deleted. ?dry=1 shows what would be added.
 * Body: multipart "file" (.json or .json.gz).
 */
export const POST = api(async (req, { user }) => {
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw bad("Выберите файл резервной копии");
  if (f.size > 5_500_000) throw bad("Файл слишком большой для загрузки через сайт (больше 5,5 МБ). Используйте скрипт scripts/backup.ts из инструкции.");
  let buf = Buffer.from(await f.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString("utf8"));
    validateBackup(parsed);
  } catch (e) {
    throw bad(e instanceof SyntaxError ? "Файл не прочитан: это не резервная копия Document Office" : (e as Error).message || "Файл не прочитан");
  }
  await ensureMigrated();
  const c = await pool().connect();
  try {
    const report = await restoreBackup(c, parsed, { dryRun: dry });
    if (!dry) await audit(user.id, "backup.restore", "system", "", { report });
    return { dry, report };
  } finally {
    c.release();
  }
});
