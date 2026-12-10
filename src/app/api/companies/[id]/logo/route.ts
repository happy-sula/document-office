import { api, bad } from "@/server/http";
import { getCompany, setCompanyLogo } from "@/server/companies";
import { saveFile } from "@/server/storage";

function imageType(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

export const POST = api(async (req, { params, user }) => {
  await getCompany(params.id);
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw bad("Файл не передан");
  if (f.size > 3 * 1024 * 1024) throw bad("Логотип больше 3 МБ");
  const buf = Buffer.from(await f.arrayBuffer());
  const mime = imageType(buf);
  if (!mime) throw bad("Логотип должен быть PNG, JPEG или WEBP");
  const saved = await saveFile(buf, f.name || "logo", mime);
  await setCompanyLogo(params.id, saved.id, user.id);
  return { file_id: saved.id };
});
export const DELETE = api(async (_req, { params, user }) => {
  await setCompanyLogo(params.id, null, user.id);
  return { ok: true };
});
