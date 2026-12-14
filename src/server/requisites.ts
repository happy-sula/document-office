/**
 * "Импортировать реквизиты": text extraction from uploaded files and recognition of Kazakhstan requisites.
 * The result is only a suggestion — nothing is saved here; the user reviews, edits and confirms.
 * Fields that are not found stay empty: nothing is invented.
 */
import JSZip from "jszip";
import { xlsxText } from "./templates/xlsx";
import { HttpError } from "./http";

export const MAX_UPLOAD = 5 * 1024 * 1024;
export const MAX_TEXT = 200_000;

// ---------- ИИН/БИН ----------
/** Official control digit check (weights 1..11, then 3..11,1,2). */
export function binChecksumOk(v: string): boolean {
  if (!/^\d{12}$/.test(v)) return false;
  const d = v.split("").map(Number);
  const w1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const w2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];
  let c = w1.reduce((s, w, i) => s + w * d[i], 0) % 11;
  if (c === 10) {
    c = w2.reduce((s, w, i) => s + w * d[i], 0) % 11;
    if (c === 10) return false;
  }
  return c === d[11];
}

/** ИИН (individual): digits 1-6 are a birth date YYMMDD, 7th = century/sex (1-6). БИН: 5th digit = 4/5/6 (entity type). */
export function binKind(v: string): "iin" | "bin" | "unknown" {
  if (!/^\d{12}$/.test(v)) return "unknown";
  const mm = Number(v.slice(2, 4));
  const fifth = Number(v[4]);
  if (fifth >= 4 && fifth <= 6 && mm >= 1 && mm <= 12) return "bin";
  const dd = Number(v.slice(4, 6));
  if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && /[1-6]/.test(v[6])) return "iin";
  return "unknown";
}

// ---------- ИИК (IBAN) ----------
export function ibanOk(v: string): boolean {
  if (!/^KZ\d{2}[A-Z0-9]{16}$/.test(v)) return false;
  const re = v.slice(4) + v.slice(0, 4);
  const digits = re.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of digits) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}

// ---------- text extraction ----------
const EXT_OK = ["txt", "text", "csv", "docx", "xlsx", "xls", "pdf", "jpg", "jpeg", "png", "webp", "heic", "gif", "bmp", "tif", "tiff", "doc", "odt", "rtf"];

export function extOf(name: string) {
  return (name.split(".").pop() || "").toLowerCase();
}

function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\uFEFF/, "");
  } catch {
    // not valid UTF-8: old Windows exports are usually Windows-1251
    try {
      return new TextDecoder("windows-1251").decode(buf);
    } catch {
      return new TextDecoder("utf-8").decode(buf);
    }
  }
}

/** Reject archives that expand to something huge (zip bombs) before reading them. */
async function safeZip(buf: Buffer) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new HttpError(400, "Файл повреждён или не является документом Office");
  }
  let total = 0;
  for (const f of Object.values(zip.files)) {
    const size = (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
    total += size;
  }
  if (total > 60 * 1024 * 1024) throw new HttpError(400, "Файл распаковывается в слишком большой объём — загрузка отклонена");
  return zip;
}

async function docxText(buf: Buffer) {
  const zip = await safeZip(buf);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new HttpError(400, "В файле .docx нет текста документа");
  return xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function pdfText(buf: Buffer) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text || "");
}

async function googleOcr(buf: Buffer, ext: string): Promise<string> {
  const { googleConnected, ocrWithGoogle } = await import("./google/ocr");
  if (!(await googleConnected())) {
    throw new HttpError(400, "Для распознавания сканов и фото нужно подключить Google в разделе «Google Drive» (бесплатно). Или вставьте текст реквизитов вручную.");
  }
  return ocrWithGoogle(buf, ext);
}

function sniff(buf: Buffer, ext: string) {
  const b = buf.subarray(0, 8);
  const isZip = b[0] === 0x50 && b[1] === 0x4b;
  const isPdf = b.subarray(0, 5).toString("latin1") === "%PDF-";
  const isOle = b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  const isPng = b[0] === 0x89 && b[1] === 0x50;
  const isJpg = b[0] === 0xff && b[1] === 0xd8;
  if (["docx", "xlsx", "odt"].includes(ext) && !isZip) return false;
  if (ext === "pdf" && !isPdf) return false;
  if (["xls", "doc"].includes(ext) && !isOle && !isZip) return false;
  if (ext === "png" && !isPng) return false;
  if (["jpg", "jpeg"].includes(ext) && !isJpg) return false;
  // executables are never accepted, whatever the name says
  if (b[0] === 0x4d && b[1] === 0x5a) return false; // MZ
  if (b.subarray(0, 4).toString("latin1") === "\x7fELF") return false;
  return true;
}

export async function extractText(buf: Buffer, filename: string): Promise<{ text: string; method: string }> {
  if (buf.length > MAX_UPLOAD) throw new HttpError(400, "Файл больше 5 МБ");
  if (!buf.length) throw new HttpError(400, "Файл пустой");
  const ext = extOf(filename);
  if (!EXT_OK.includes(ext)) throw new HttpError(400, `Формат .${ext || "?"} не поддерживается. Подходят: TXT, DOCX, PDF, XLSX, XLS, JPG, PNG`);
  if (!sniff(buf, ext)) throw new HttpError(400, "Содержимое файла не соответствует его расширению — загрузка отклонена");
  let text = "";
  let method = ext;
  if (["txt", "text", "csv"].includes(ext)) text = decodeText(buf);
  else if (ext === "docx") text = await docxText(buf);
  else if (ext === "xlsx") {
    await safeZip(buf);
    text = (await xlsxText(buf, 300)).map((r) => r.filter(Boolean).join("\t")).join("\n");
  } else if (ext === "pdf") {
    text = await pdfText(buf).catch(() => "");
    // a scan has no text layer → OCR
    if (text.replace(/\s/g, "").length < 20) {
      text = await googleOcr(buf, ext);
      method = "pdf-ocr";
    }
  } else if (["xls", "doc", "odt", "rtf"].includes(ext)) {
    text = await googleOcr(buf, ext);
    method = `${ext}-google`;
  } else {
    text = await googleOcr(buf, ext);
    method = "image-ocr";
  }
  return { text: text.slice(0, MAX_TEXT), method };
}

// ---------- recognition ----------
export type FieldKey =
  | "name"
  | "legal_form"
  | "bin"
  | "legal_address"
  | "actual_address"
  | "director_name"
  | "director_position"
  | "bank_name"
  | "bik"
  | "iik"
  | "kbe"
  | "knp"
  | "phone"
  | "email";

export type ParsedField = { value: string; candidates: string[]; warning?: string };
export type ParsedRequisites = {
  fields: Record<FieldKey, ParsedField>;
  bank_accounts: { bank_name: string; bik: string; iik: string }[];
  bin_kind: "iin" | "bin" | "unknown" | "";
  extra: string[];
  warnings: string[];
};

const LETTER = "A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі";
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:;,.\-–—]+|[\s;,]+$/g, "").trim();

/** WhatsApp/Telegram export prefixes: "[12.12.2026, 10:15] Имя: текст" or "12.12.2026, 10:15 - Имя: текст". */
function stripChatPrefixes(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\[?\d{1,2}[./]\d{1,2}[./]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*(?:[-–]\s*)?[^:\n]{1,40}:\s+/, ""))
    .join("\n");
}

type Label = { key: FieldKey; re: RegExp };
// JS \b does not work with Cyrillic: labels end at a non-letter
const B = `(?=$|[^${"A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі0-9"}])`;
const L = (src: string) => new RegExp(`^(${src})${B}`, "i");
const LABELS_RAW: { key: FieldKey; src: string }[] = [
  { key: "name", src: String.raw`(?:полное\s+)?(?:наименование(?:\s+(?:организации|компании|юр\.?\s*лица|клиента|покупателя|заказчика))?|название|компания|организация|покупатель|заказчик|клиент|контрагент|бенефициар|получатель)` },
  { key: "bin", src: String.raw`ИИН\s*\/\s*БИН|БИН\s*\/\s*ИИН|БИН|ИИН|БСН|ЖСН|BIN|IIN` },
  { key: "legal_address", src: String.raw`юридический\s+адрес|юр\.?\s*адрес|адрес\s+регистрации|заңды\s+мекенжай|адрес\s+местонахождения|место\s*нахождени[ея]|legal\s+address` },
  { key: "actual_address", src: String.raw`фактический\s+адрес|факт\.?\s*адрес|почтовый\s+адрес|адрес\s+доставки|нақты\s+мекенжай|actual\s+address` },
  { key: "legal_address", src: String.raw`адрес|мекенжай|address` },
  { key: "bank_name", src: String.raw`банк(\s+бенефициара|\s+получателя)?|наименование\s+банка|bank` },
  { key: "bik", src: String.raw`БИК|BIC|SWIFT|БСК` },
  { key: "iik", src: String.raw`ИИК|IBAN|ЖСК|р\/?с|расч[её]тный\s+сч[её]т|сч[её]т|номер\s+сч[её]та` },
  { key: "kbe", src: String.raw`КБе|КБЕ|Кбе|код\s+бенефициара` },
  { key: "knp", src: String.raw`КНП|код\s+назначения\s+платежа` },
  { key: "phone", src: String.raw`тел(ефон)?\.?|моб(\.|ильный)?|phone|whatsapp|контакты` },
  { key: "email", src: String.raw`e-?mail|эл\.?\s*почта|электронная\s+почта|почта` },
];
const LABELS: Label[] = LABELS_RAW.map((x) => ({ key: x.key, re: L(x.src) }));
// another label later on the same line ends the value ("ИИК KZ… БИК CASPKZKA Банк …")
const NEXT_LABEL = new RegExp(`\\s(?:${LABELS_RAW.filter((x) => x.key !== "name" && x.key !== "bank_name").map((x) => x.src).join("|")})${B}\\s*[:\\-–]?`, "i");
const POSITIONS = /(генеральн(ый|ого)\s+директор|исполнительн(ый|ого)\s+директор|директор|руководител[ья]|председател[ья]\s+правления|управляющ(ий|его)|президент|индивидуальн(ый|ого)\s+предпринимател[ья]|бас\s+директор)/i;

function emptyFields(): Record<FieldKey, ParsedField> {
  const keys: FieldKey[] = ["name", "legal_form", "bin", "legal_address", "actual_address", "director_name", "director_position", "bank_name", "bik", "iik", "kbe", "knp", "phone", "email"];
  return Object.fromEntries(keys.map((k) => [k, { value: "", candidates: [] }])) as unknown as Record<FieldKey, ParsedField>;
}

function push(f: ParsedField, v: string) {
  const c = clean(v);
  if (!c) return;
  if (!f.candidates.some((x) => x.toLowerCase() === c.toLowerCase())) f.candidates.push(c);
}

export function normalizePhone(s: string): string | null {
  const d = s.replace(/\D/g, "");
  let n = d;
  if (n.length === 11 && (n[0] === "8" || n[0] === "7")) n = "7" + n.slice(1);
  else if (n.length === 10 && n[0] === "7") n = "7" + n;
  else return null;
  return `+7 ${n.slice(1, 4)} ${n.slice(4, 7)} ${n.slice(7, 9)} ${n.slice(9, 11)}`;
}

function legalFormOf(name: string): string {
  if (/^(ТОО|товарищество\s+с\s+ограниченной)/i.test(name) || /\bЖШС\b/.test(name)) return "ТОО";
  if (/^(ИП|индивидуальный\s+предприниматель)/i.test(name) || /\bЖК\b/.test(name)) return "ИП";
  if (/^(АО|акционерное\s+общество)/i.test(name) || /\bАҚ\b/.test(name)) return "АО";
  if (/^(ПК|производственный\s+кооператив)/i.test(name)) return "ПК";
  if (/^(ГКП|РГП|КГП|ГУ|КГУ|РГУ)\b/.test(name)) return "Гос.";
  if (/^(ОФ|ОЮЛ|общественн)/i.test(name)) return "НКО";
  return "";
}

export function parseRequisites(raw: string): ParsedRequisites {
  const text = stripChatPrefixes(raw.replace(/ /g, " ").replace(/[“”«»„]/g, (m) => (m === "«" || m === "»" ? m : '"')));
  const lines = text
    .split(/\r?\n/)
    .flatMap((l) => l.split(/\t+|\s{3,}|;\s*/))
    .map((l) => l.trim())
    .filter(Boolean);
  const f = emptyFields();
  const used = new Set<number>();
  const extra: string[] = [];
  const warnings: string[] = [];

  // 1) "Label: value" / "Label value" / label on its own line followed by the value
  lines.forEach((line, i) => {
    for (const lb of LABELS) {
      const m = lb.re.exec(line);
      if (!m) continue;
      let rest = line.slice(m[0].length).replace(/^[\s:.\-–—№#]+/, "");
      if (!rest && lines[i + 1] && !LABELS.some((x) => x.re.test(lines[i + 1]))) {
        rest = lines[i + 1];
        used.add(i + 1);
      }
      if (rest) {
        const cut = NEXT_LABEL.exec(" " + rest);
        if (cut && cut.index > 0) rest = rest.slice(0, cut.index - 1);
        push(f[lb.key], rest);
        used.add(i);
      }
      break;
    }
  });

  const all = text;
  // 2) identifiers anywhere in the text
  for (const m of all.matchAll(/(?<![\dA-Z])(\d{12})(?!\d)/g)) push(f.bin, m[1]);
  for (const m of all.matchAll(/\bKZ\s?\d{2}(?:\s?[A-Z0-9]){16}\b/gi)) push(f.iik, m[0].replace(/\s/g, "").toUpperCase());
  for (const m of all.matchAll(/\b([A-Z]{4}KZ[A-Z0-9]{2})(?:[A-Z0-9]{3})?\b/g)) push(f.bik, m[1]);
  for (const m of all.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) push(f.email, m[0]);
  for (const m of all.matchAll(/(?<![\d])(?:\+?7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g)) {
    const p = normalizePhone(m[0]);
    if (p) push(f.phone, p);
  }
  for (const m of all.matchAll(/(?<![А-Яа-я])(?:К\s?бе|код\s+бенефициара)\s*[:\-]?\s*(\d{2})(?!\d)/gi)) push(f.kbe, m[1]);
  for (const m of all.matchAll(/(?<![А-Яа-я])(?:КНП|код\s+назначения\s+платежа)\s*[:\-]?\s*(\d{3})(?!\d)/gi)) push(f.knp, m[1]);
  // names with a legal form at the start (ТОО «…», ИП …)
  const nameRe = new RegExp(`(?:^|[\\s,:;])((?:ТОО|ИП|АО|ЖШС|ПК|Товарищество с ограниченной ответственностью|Индивидуальный предприниматель|Акционерное общество)\\s*["«]?[${LETTER}0-9][^\\n\\t,;]{1,150}?["»]?)(?=$|[\\n\\t,;]|\\s+(?:БИН|ИИН|БСН|ЖСН)\\b)`, "gm");
  for (const m of all.matchAll(nameRe)) {
    const v = clean(m[1]);
    if (!/^(ИП|ТОО|АО)\s*$/.test(v) && !/банк|bank/i.test(v)) push(f.name, v);
  }
  // director: "Директор: Иванов И.И.", "в лице Директора Иванова Ивана Ивановича"
  const dirRe = new RegExp(`${POSITIONS.source}\\s*[:\\-–]?\\s*([${LETTER}][${LETTER}-]+(?:(?:\\s+[${LETTER}][${LETTER}-]{2,}){1,2}|\\s+[${LETTER}]\\.\\s*[${LETTER}]\\.?))`, "gi");
  for (const m of all.matchAll(dirRe)) {
    const pos = clean(m[1]);
    const nm = clean(m[m.length - 1]);
    if (!/^(ТОО|ИП|АО)$/i.test(nm)) {
      push(f.director_name, nm);
      push(f.director_position, pos.charAt(0).toUpperCase() + pos.slice(1).toLowerCase());
    }
  }

  // 3) validation and choice of the main value
  // ИИН/БИН: prefer one that passes the checksum; a director's ИИН labelled as such is not the organisation's
  const dirIin = new Set<string>();
  for (const m of all.matchAll(/(директор|руководител|предпринимател)[^\n]{0,60}?ИИН\s*[:\-]?\s*(\d{12})/gi)) dirIin.add(m[2]);
  const bins = f.bin.candidates.filter((b) => /^\d{12}$/.test(b));
  f.bin.candidates = bins;
  const goodBins = bins.filter(binChecksumOk);
  f.bin.value = goodBins.find((b) => !dirIin.has(b)) || goodBins[0] || "";
  if (!f.bin.value && bins.length) warnings.push(`ИИН/БИН ${bins.join(", ")} не прошёл проверку контрольной цифры — проверьте номер`);
  if (bins.length > 1) f.bin.warning = "Найдено несколько номеров — выберите нужный";
  const kind = f.bin.value ? binKind(f.bin.value) : "";

  const ibans = f.iik.candidates.flatMap((x) => x.replace(/\s/g, "").toUpperCase().match(/KZ\d{2}[A-Z0-9]{16}/g) || []);
  f.iik.candidates = [...new Set(ibans)];
  const goodIbans = f.iik.candidates.filter(ibanOk);
  f.iik.value = goodIbans[0] || "";
  if (!f.iik.value && f.iik.candidates.length) warnings.push(`ИИК ${f.iik.candidates.join(", ")} не прошёл проверку контрольной суммы`);
  if (f.iik.candidates.length > 1) f.iik.warning = "Найдено несколько счетов";

  f.bik.candidates = f.bik.candidates.map((x) => x.toUpperCase().replace(/\s/g, "")).filter((x) => /^[A-Z]{4}KZ[A-Z0-9]{2}$/.test(x));
  f.bik.value = f.bik.candidates[0] || "";
  if (!/^\d{2}$/.test(f.kbe.candidates[0] || "")) f.kbe.candidates = f.kbe.candidates.filter((x) => /^\d{2}$/.test(x));
  f.kbe.value = f.kbe.candidates[0] || "";
  f.knp.candidates = f.knp.candidates.filter((x) => /^\d{3}$/.test(x));
  f.knp.value = f.knp.candidates[0] || "";
  f.email.candidates = f.email.candidates.filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  f.email.value = f.email.candidates[0] || "";
  f.phone.candidates = f.phone.candidates.map((p) => normalizePhone(p) || "").filter(Boolean);
  f.phone.candidates = [...new Set(f.phone.candidates)];
  f.phone.value = f.phone.candidates[0] || "";

  // bank name: a labelled value, or "АО «… Банк …»"
  for (const m of all.matchAll(/(АО\s*["«][^"»\n]*банк[^"»\n]*["»]|АО\s+["«]?[A-Za-zА-Яа-я ]*Bank[^,\n]*["»]?|[A-Za-z]+ Bank( Kazakhstan)?)/gi)) push(f.bank_name, m[0]);
  f.bank_name.candidates = f.bank_name.candidates.map((b) => b.replace(/^банк\s*[:\-]?\s*/i, "")).filter((b) => !/^\d+$/.test(b) && !/^[A-Z]{4}KZ/.test(b));
  f.bank_name.value = f.bank_name.candidates[0] || "";

  // name: a labelled name first, otherwise the first one with a legal form; never a bank
  f.name.candidates = f.name.candidates
    .map((n) => n.replace(/\s*(БИН|ИИН|БСН|ЖСН)\s*[:\-]?\s*\d{12}.*$/i, "").replace(/,\s*$/, ""))
    .filter((n) => n.length > 2 && !/^(\d+|KZ\w+)$/i.test(n) && !/банк|bank/i.test(n));
  f.name.candidates = [...new Set(f.name.candidates)];
  f.name.value = f.name.candidates[0] || "";
  if (f.name.candidates.length > 1) f.name.warning = "Найдено несколько наименований — выберите нужное";
  f.legal_form.value = legalFormOf(f.name.value);
  if (f.legal_form.value === "ИП" && kind === "bin") warnings.push("У ИП обычно ИИН, а найден номер с признаками БИН — проверьте");
  if (["ТОО", "АО"].includes(f.legal_form.value) && kind === "iin") warnings.push("У ТОО/АО должен быть БИН, а найден номер с признаками ИИН — проверьте");

  for (const k of ["legal_address", "actual_address", "director_position", "director_name"] as FieldKey[]) {
    f[k].candidates = f[k].candidates.filter((x) => x.length > 2);
    f[k].value = f[k].candidates[0] || "";
  }
  if (!f.director_position.value && f.legal_form.value === "ИП" && f.director_name.value) f.director_position.value = "Индивидуальный предприниматель";
  for (const k of Object.keys(f) as FieldKey[]) if (f[k].candidates.length > 1 && !f[k].warning) f[k].warning = "Есть другие варианты";

  // lines that were not recognised are kept as "extra" so the user can copy them to notes
  const recognised = new Set(Object.values(f).flatMap((x) => x.candidates.map((c) => c.toLowerCase())));
  lines.forEach((l, i) => {
    if (used.has(i)) return;
    const c = clean(l);
    if (c.length > 3 && c.length < 300 && ![...recognised].some((r) => c.toLowerCase().includes(r) || r.includes(c.toLowerCase()))) extra.push(c);
  });

  // several bank accounts (for companies)
  const accounts = f.iik.candidates.map((iik, i) => ({ iik, bik: f.bik.candidates[i] || f.bik.candidates[0] || "", bank_name: f.bank_name.candidates[i] || f.bank_name.candidates[0] || "" }));

  return { fields: f, bank_accounts: accounts, bin_kind: kind, extra: extra.slice(0, 30), warnings };
}
