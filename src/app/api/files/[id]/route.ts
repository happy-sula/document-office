import { api, contentDisposition, notFound } from "@/server/http";
import { getFile } from "@/server/storage";

export const GET = api(async (req, { params }) => {
  if (!/^[0-9a-f-]{36}$/.test(params.id)) throw notFound();
  const f = await getFile(params.id);
  if (!f) throw notFound("Файл не найден");
  const inline = req.nextUrl.searchParams.get("inline") === "1" && /^(application\/pdf|image\/(png|jpeg|webp))$/.test(f.meta.mime);
  return new Response(new Uint8Array(f.data), {
    headers: {
      "Content-Type": f.meta.mime,
      "Content-Disposition": contentDisposition(f.meta.original_name, inline),
      "Cache-Control": "private, max-age=300",
      ...(f.meta.mime === "application/pdf" ? {} : { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" }),
    },
  });
});
