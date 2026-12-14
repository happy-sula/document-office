import { api, bad } from "@/server/http";
import { audit } from "@/server/audit";
import { MAX_TEXT, MAX_UPLOAD, extractText, parseRequisites } from "@/server/requisites";

/**
 * Recognise requisites from pasted text (JSON {text}) or an uploaded file (multipart "file").
 * Nothing is saved: the result is shown to the user for review.
 */
export const POST = api(async (req, { user }) => {
  const ct = req.headers.get("content-type") || "";
  let text = "";
  let source = "text";
  if (ct.includes("multipart/form-data")) {
    const len = Number(req.headers.get("content-length") || 0);
    if (len > MAX_UPLOAD + 100_000) throw bad("Файл больше 5 МБ");
    const form = await req.formData();
    const f = form.get("file");
    if (!(f instanceof File)) throw bad("Выберите файл");
    const r = await extractText(Buffer.from(await f.arrayBuffer()), f.name);
    text = r.text;
    source = r.method;
  } else {
    const b = (await req.json().catch(() => null)) as { text?: unknown } | null;
    text = typeof b?.text === "string" ? b.text : "";
    if (text.length > MAX_TEXT) throw bad("Текст слишком длинный");
  }
  if (!text.trim()) throw bad("Не удалось найти текст. Вставьте реквизиты текстом или загрузите другой файл.");
  const parsed = parseRequisites(text);
  await audit(user.id, "requisites.parse", "requisites", "", { source, found: Object.entries(parsed.fields).filter(([, v]) => v.value).map(([k]) => k) });
  return { ...parsed, source, text: text.slice(0, 20_000) };
});
