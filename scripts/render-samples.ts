/**
 * Real generation check: renders each document type with the real templates through the same code path as the site
 * (detect → mapping → buildContext → renderXlsx → PDF via LibreOffice) and runs the pre-generation checks.
 *   npx tsx scripts/render-samples.ts <templates dir> <output dir>
 * Templates dir: invoice.xlsx, avr.xlsx, waybill.xlsx, esf.xlsx
 */
import fs from "node:fs";
import path from "node:path";
import { detect, defaultMapping } from "../src/server/templatesService";
import { renderXlsx, xlsxText } from "../src/server/templates/xlsx";
import { buildContext, type CompanySnap, type DocData } from "../src/server/context";
import { checkRendered } from "../src/server/docChecks";
import { checkDocument } from "../src/lib/docSchemas";
import { toPdf } from "../src/server/pdf";

const [dir, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

const company: CompanySnap = {
  id: "c1", full_name: "ИП 13 Sep", short_name: "ИП 13 Sep", nickname: "@pechat", legal_form: "ИП", bin: "040913501254",
  legal_address: "Талгарский район, Амангельды, УЛИЦА ТАЛҒАР, дом 1", actual_address: "", phone: "", email: "",
  bank_name: "АО «KASPI BANK»", bik: "CASPKZKA", iik: "KZ78722S000043765905", kbe: "19", knp: "859",
  director_name: "Хапизов Сабит Нурланович", director_position: "Индивидуальный предприниматель", signer_name: "", signer_basis: "", vat_payer: false, vat_rate: "0",
};
const shortClient = { name: "ТОО «Клиент»", bin: "987654321098", address: "г. Астана, пр. Мангилик Ел, 5", iik: "KZ123456789012345678", bank_name: "АО «Halyk Bank»", bik: "HSBKKZKX", director_name: "Иванов И. И.", director_position: "Директор" };
const longClient = {
  ...shortClient,
  name: "Товарищество с ограниченной ответственностью «Казахстанская международная производственно-торговая компания по выпуску полиграфической продукции»",
  address: "Республика Казахстан, г. Алматы, Медеуский район, проспект Достык, дом 210, блок Б, этаж 14, офис 1405, БЦ «Кошкар-Ата»",
  director_name: "Абдрахманова-Сейтказиева Айгерим Нурлановна",
};
const names = ["Изготовление печати круглой с защитой", "Штамп угловой", "Факсимиле", "Изготовление печати автоматической оснастки Colop Printer R40 с гравировкой логотипа и дополнительной защитой от подделки (микротекст, растровая сетка, гильош)", "Доставка курьером по городу"];
function items(n: number, docType: string) {
  return Array.from({ length: n }, (_, i) => ({
    name: names[i % names.length] + (n > 5 ? ` (партия ${i + 1})` : ""),
    code: `00${i + 1}`,
    unit: "шт",
    quantity: String((i % 3) + 1),
    qty_requested: String((i % 3) + 1 + (docType === "waybill" && i === 0 ? 1 : 0)),
    unit_price: ["8500", "6000", "12500.50", "45000", "1500"][i % 5],
    vat_rate: docType === "esf" && i % 2 ? "12" : "",
    work_date: i % 2 ? "" : "2026-12-10",
    report_info: "",
    excise_rate: "",
    excise_amount: "",
  }));
}
const fieldsFor: Record<string, Record<string, string>> = {
  invoice: { contract: "Договор №45 от 01.02.2026" },
  avr: { contract: "Договор №45 от 01.02.2026", work_date_mode: "dash", attachments: "Фотоотчёт", attachment_pages: "3", sign_date: "2026-12-15" },
  waybill: { responsible_person: "Сидоров С. С.", transport_org: "ТОО «Логистика»", ttn_number: "77", ttn_date: "2026-12-15", vat_mode: "included", poa_number: "15", poa_date: "2026-12-14", poa_issued_by: "ТОО «Клиент»" },
  esf: { turnover_date: "2026-12-14", contract: "Договор №45 от 01.02.2026", payment_terms: "Безналичный расчет", dispatch_method: "Самовывоз", vat_mode: "included" },
};
const label: Record<string, string> = { invoice: "Счёт на оплату", avr: "АВР", waybill: "Накладная", esf: "Счёт-фактура" };

async function main() {
  const report: string[] = [];
  for (const t of ["invoice", "avr", "waybill", "esf"]) {
    const file = path.join(dir, `${t}.xlsx`);
    if (!fs.existsSync(file)) continue;
    const buf = fs.readFileSync(file);
    const mapping = defaultMapping(await detect(buf, "xlsx"));
    for (const [variant, n, client] of [["1-позиция", 1, shortClient], ["5-позиций", 5, shortClient], ["30-позиций-длинные-реквизиты", 30, longClient]] as const) {
      const data: DocData = { company, client, items: items(n, t), fields: fieldsFor[t] };
      const ctx = buildContext({ docType: t, number: "112", date: "2026-12-15", data });
      const base = checkDocument({ doc_type: t, date: "2026-12-15", client: client as never, company: company as never, items: data.items as never, fields: data.fields as never }, { forGenerate: true });
      const r = await checkRendered(t, { buf, mapping, format: "xlsx" }, ctx);
      const xlsx = await renderXlsx(buf, mapping, ctx);
      const base2 = `${label[t]} — ${variant}`;
      fs.writeFileSync(path.join(out, `${base2}.xlsx`), xlsx);
      const t0 = Date.now();
      const pdf = await toPdf(xlsx, "xlsx", mapping.pdf ?? {});
      fs.writeFileSync(path.join(out, `${base2}.pdf`), pdf);
      const text = (await xlsxText(xlsx, 400)).map((x) => x.join(" ")).join("\n");
      report.push(
        `## ${base2}\n- PDF: ${Date.now() - t0} мс; итог: ${ctx.vars.total_amount.text}; НДС: ${ctx.vars.vat_amount.text}; прописью: ${ctx.vars.amount_words.text}` +
          `\n- ошибки формы: ${[...base.errors, ...r.errors].join("; ") || "нет"}\n- предупреждения: ${[...base.warnings, ...r.warnings].join("; ") || "нет"}` +
          `\n- остались {{…}}: ${/\{\{/.test(text) ? "ДА" : "нет"}`,
      );
    }
  }
  fs.writeFileSync(path.join(out, "render-report.md"), report.join("\n\n") + "\n");
  console.log(report.join("\n\n"));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
