/**
 * Real templates (АВР Р-1 and invoices of both companies). Run with TEST_TEMPLATES_DIR=/dir containing
 * avr13.xlsx, avrMat.xlsx, inv13.xlsx, invMat.xlsx (exported from Google Drive). Skipped otherwise.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { detect, defaultMapping } from "../src/server/templatesService";
import { renderXlsx, xlsxText } from "../src/server/templates/xlsx";
import { buildContext } from "../src/server/context";

const DIR = process.env.TEST_TEMPLATES_DIR;
const run = DIR && fs.existsSync(DIR) ? describe : describe.skip;
const company = { full_name: "ИП 13 Sep", short_name: "ИП 13 Sep", legal_form: "ИП", bin: "040913501254", legal_address: "Талгар", signer_name: "Хапизов С. Н.", vat_payer: false, vat_rate: "0" };
const longName = "Товарищество с ограниченной ответственностью «Казахстанская международная производственно-торговая компания по выпуску полиграфической продукции»";

async function render(file: string, docType: string, n: number, fields: Record<string, string | undefined> = {}) {
  const buf = fs.readFileSync(path.join(DIR!, file));
  const mapping = defaultMapping(await detect(buf, "xlsx"));
  const items = Array.from({ length: n }, (_, i) => ({ name: `Услуга ${i + 1} ` + "очень длинное описание ".repeat(i % 3 ? 1 : 6), unit: "шт", quantity: String(i + 1), unit_price: "123456789.99" }));
  const ctx = buildContext({ docType, number: "112", date: "2026-12-14", data: { company, client: { name: longName, bin: "123456789012", address: "г. Алматы, пр. Абая 150/230, офис 1205" }, items, fields } } as never);
  const out = await renderXlsx(buf, mapping, ctx);
  const text = (await xlsxText(out)).map((r) => r.join(" ")).join("\n");
  const zip = await JSZip.loadAsync(out);
  const sheet = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
  const wb = await zip.file("xl/workbook.xml")!.async("string");
  return { text, sheet, wb };
}

run("real templates", () => {
  for (const f of ["avr13.xlsx", "avrMat.xlsx"]) {
    it(`${f}: contract from the document, work date «-» by default, no placeholders left`, async () => {
      const r = await render(f, "avr", 2, { contract: "Договор №45 от 01.02.2026" });
      expect(r.text).toContain("Договор №45 от 01.02.2026");
      expect(r.text).toContain(longName);
      expect(r.text).not.toMatch(/\[Наименование|\{\{|___|__\.__/);
      const d = await render(f, "avr", 1, {});
      expect(d.text).toContain("Без договора");
      expect(d.text).toMatch(/Услуга 1[^\n]*\s-\s/);
    });
    it(`${f}: many items flow onto pages with a repeated header`, async () => {
      const r = await render(f, "avr", 15);
      expect(r.wb).toContain("_xlnm.Print_Titles");
      expect(r.sheet).toContain('fitToHeight="0"');
    });
  }
  it("avr13.xlsx: the spare empty table row is hidden", async () => {
    const r = await render("avr13.xlsx", "avr", 3);
    expect(r.sheet).toMatch(/<row[^>]*r="23"[^>]*hidden="1"/);
  });
  for (const f of ["inv13.xlsx", "invMat.xlsx"]) {
    it(`${f}: client, contract, totals`, async () => {
      const r = await render(f, "invoice", 3, { contract: "Договор №7" });
      expect(r.text).toContain(longName);
      expect(r.text).toContain("Договор №7");
      expect(r.text).not.toMatch(/\[номер\]|\[наименование|___/);
    });
  }
});
