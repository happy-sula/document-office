import { api, bad } from "@/server/http";
import { listChildren, uploadFile } from "@/server/google/drive";
import { audit } from "@/server/audit";

const ALLOWED = /\.(pdf|docx|xlsx|xlsm|doc|xls|png|jpe?g|zip|txt|csv)$/i;

/** Upload a file into a chosen Drive folder. Existing files are never overwritten. */
export const POST = api(async (req, { user }) => {
  const form = await req.formData();
  const f = form.get("file");
  const folder = String(form.get("folder_id") || "");
  if (!(f instanceof File)) throw bad("Файл не передан");
  if (!folder) throw bad("Не выбрана папка");
  if (!ALLOWED.test(f.name)) throw bad("Недопустимый тип файла");
  if (f.size > 50 * 1024 * 1024) throw bad("Файл больше 50 МБ");
  const existing = await listChildren(folder);
  let name = f.name;
  if (existing.some((x) => x.name === name)) name = name.replace(/(\.\w+)$/, ` (${new Date().toISOString().slice(0, 16).replace("T", " ")})$1`);
  const r = await uploadFile(folder, name, f.type || "application/octet-stream", Buffer.from(await f.arrayBuffer()));
  await audit(user.id, "drive.upload", "drive", r.id!, { name });
  return { id: r.id, name: r.name, link: r.webViewLink };
});
