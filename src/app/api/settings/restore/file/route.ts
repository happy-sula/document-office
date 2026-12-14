import { z } from "zod";
import { api, bad } from "@/server/http";
import { ensureMigrated, pool } from "@/server/db";
import { restoreFile } from "@/server/backup";

const meta = z.object({
  id: z.string().uuid(),
  original_name: z.string().min(1).max(500),
  mime: z.string().min(1).max(200),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  created_at: z.string().max(40).optional(),
});

/** Owner only. One file from a full backup (multipart: meta JSON + file). Existing content is never overwritten. */
export const POST = api(async (req) => {
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw bad("Нет файла");
  if (f.size > 5_500_000) throw bad("Файл больше 5,5 МБ — восстановите его через скрипт scripts/backup.ts");
  let m: z.infer<typeof meta>;
  try {
    m = meta.parse(JSON.parse(String(form.get("meta") || "{}")));
  } catch {
    throw bad("Некорректное описание файла в копии");
  }
  await ensureMigrated();
  try {
    return await restoreFile(pool(), m, Buffer.from(await f.arrayBuffer()));
  } catch (e) {
    throw bad((e as Error).message);
  }
});
