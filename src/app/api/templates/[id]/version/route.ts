import { api, bad } from "@/server/http";
import { uploadTemplateVersion } from "@/server/templatesService";

export const POST = api(async (req, { params, user }) => {
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw bad("Файл не передан");
  return uploadTemplateVersion(params.id, Buffer.from(await f.arrayBuffer()), f.name, user.id);
});
