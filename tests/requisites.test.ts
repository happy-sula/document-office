import { describe, expect, it } from "vitest";
import fs from "node:fs";
import JSZip from "jszip";
import { binChecksumOk, binKind, extractText, ibanOk, normalizePhone, parseRequisites } from "../src/server/requisites";

describe("requisites: validation", () => {
  it("ИИН/БИН control digit and kind", () => {
    expect(binChecksumOk("040913501254")).toBe(true);
    expect(binChecksumOk("040913501255")).toBe(false);
    expect(binKind("040913501254")).toBe("iin");
    expect(binChecksumOk("180740000006")).toBe(true);
    expect(binKind("180740000006")).toBe("bin");
  });
  it("ИИК (IBAN) checksum, phones", () => {
    expect(ibanOk("KZ21722S000052420786")).toBe(true);
    expect(ibanOk("KZ21722S000052420787")).toBe(false);
    expect(normalizePhone("8 (701) 123-45-67")).toBe("+7 701 123 45 67");
    expect(normalizePhone("+77011234567")).toBe("+7 701 123 45 67");
  });
});

describe("requisites: recognition", () => {
  it("WhatsApp message with a full set of requisites", () => {
    const r = parseRequisites(`[12.12.2026, 10:15] Айгерим: Добрый день, наши реквизиты:
[12.12.2026, 10:15] Айгерим: ТОО «Строй Мастер Алматы»
БИН 180740000006
Юр. адрес: г. Алматы, ул. Розыбакиева 247, оф. 12
Факт. адрес: г. Алматы, мкр. Самал-2, д. 58
ИИК KZ21 722S 0000 5242 0786
БИК CASPKZKA
Банк: АО «Kaspi Bank»
Кбе 17
Директор: Сейткали Нурлан Маратович
тел. 8 (701) 123-45-67, email: info@stroymaster.kz`);
    const v = Object.fromEntries(Object.entries(r.fields).map(([k, x]) => [k, x.value]));
    expect(v).toMatchObject({
      name: "ТОО «Строй Мастер Алматы»",
      legal_form: "ТОО",
      bin: "180740000006",
      legal_address: "г. Алматы, ул. Розыбакиева 247, оф. 12",
      actual_address: "г. Алматы, мкр. Самал-2, д. 58",
      director_name: "Сейткали Нурлан Маратович",
      director_position: "Директор",
      bank_name: "АО «Kaspi Bank»",
      bik: "CASPKZKA",
      iik: "KZ21722S000052420786",
      kbe: "17",
      phone: "+7 701 123 45 67",
      email: "info@stroymaster.kz",
    });
    expect(r.bin_kind).toBe("bin");
  });

  it("a table (DOCX/XLSX) with labels and values in cells; ИП with ИИН", () => {
    const r = parseRequisites("Наименование\tИП Мәткерім Н.Д\nИИН\t970921300850\nАдрес\tТалгарский район, Талгар, мкр. Арман, ул. Мағжан Жұмабаев, 28\nИИК\tKZ21722S000052420786\nБИК\tCASPKZKA");
    expect(r.fields.name.value).toBe("ИП Мәткерім Н.Д");
    expect(r.fields.legal_form.value).toBe("ИП");
    expect(r.fields.bin.value).toBe("970921300850");
    expect(r.bin_kind).toBe("iin");
    expect(r.fields.legal_address.value).toMatch(/^Талгарский район/);
  });

  it("does not invent: missing fields stay empty; a wrong БИН is reported, not used", () => {
    const r = parseRequisites("ТОО Ромашка\nБИН 180740000007");
    expect(r.fields.bin.value).toBe("");
    expect(r.fields.bin.candidates).toEqual(["180740000007"]);
    expect(r.warnings.join(" ")).toMatch(/контрольной цифры/);
    expect(r.fields.iik.value).toBe("");
    expect(r.fields.bank_name.value).toBe("");
    expect(r.fields.director_name.value).toBe("");
  });

  it("several organisations → candidates, director's ИИН is not taken as the company's", () => {
    const r = parseRequisites("Поставщик: ИП 13 Sep, ИИН 040913501254\nПокупатель: ТОО «Альфа», БИН 180740000006\nДиректор Ахметов Ержан, ИИН 040913501254");
    expect(r.fields.name.candidates.length).toBeGreaterThan(1);
    expect(r.fields.bin.candidates).toEqual(expect.arrayContaining(["040913501254", "180740000006"]));
    expect(r.fields.bin.value).toBe("180740000006");
  });
});

describe("requisites: files", () => {
  it("DOCX text", async () => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", "<Types/>");
    zip.file("word/document.xml", `<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>БИН</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>180740000006</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>ТОО &quot;Бета&quot;</w:t></w:r></w:p></w:body></w:document>`);
    const buf = await zip.generateAsync({ type: "nodebuffer" });
    const t = await extractText(buf, "rekv.docx");
    const r = parseRequisites(t.text);
    expect(r.fields.bin.value).toBe("180740000006");
    expect(r.fields.name.value).toBe('ТОО "Бета"');
  });
  it("TXT in Windows-1251", async () => {
    const buf = Buffer.from([0xc1, 0xc8, 0xcd, 0x20, ...Buffer.from("180740000006")]); // "БИН 180740000006"
    const t = await extractText(buf, "r.txt");
    expect(t.text).toBe("БИН 180740000006");
  });
  it("rejects a file whose content does not match the extension, and executables", async () => {
    await expect(extractText(Buffer.from("MZ\x90\x00fake"), "r.txt")).rejects.toThrow(/не соответствует/);
    await expect(extractText(Buffer.from("hello"), "r.pdf")).rejects.toThrow(/не соответствует/);
    await expect(extractText(Buffer.from("x"), "r.exe")).rejects.toThrow(/не поддерживается/);
  });
  const pdf = "/tmp/tt/inv13-long.pdf";
  it.skipIf(!fs.existsSync(pdf))("PDF with a text layer (rendered invoice)", async () => {
    const t = await extractText(fs.readFileSync(pdf), "invoice.pdf");
    const r = parseRequisites(t.text);
    expect(r.fields.bin.candidates).toEqual(expect.arrayContaining(["040913501254"]));
    expect(r.fields.bik.value).toBe("CASPKZKA");
  });
});
