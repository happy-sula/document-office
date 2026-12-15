import { describe, expect, it } from "vitest";
import { buildContext, computeDoc, computeTotals, type CompanySnap, type DocData } from "../src/server/context";
import { quantityInWords, vatOnTop } from "../src/server/money";
import { checkDocument, schemaFor, MAIN_DOC_TYPES, variablesFor, allKnownVariables } from "../src/lib/docSchemas";

const company = (vat = false): CompanySnap => ({
  id: "c1",
  full_name: "ИП 13 Sep",
  short_name: "ИП 13 Sep",
  nickname: "",
  legal_form: "ИП",
  bin: "040913501254",
  legal_address: "Талгарский район, Амангельды, ул. Талғар 1",
  actual_address: "",
  phone: "",
  email: "",
  bank_name: "АО «KASPI BANK»",
  bik: "CASPKZKA",
  iik: "KZ78722S000043765905",
  kbe: "19",
  knp: "859",
  director_name: "Хапизов Сабит Нурланович",
  director_position: "Индивидуальный предприниматель",
  signer_name: "",
  signer_basis: "",
  vat_payer: vat,
  vat_rate: vat ? "12" : "0",
});
const client = { name: "ТОО «Клиент»", bin: "987654321098", address: "г. Астана, пр. Мангилик Ел, 5", iik: "KZ123", bank_name: "АО «Halyk Bank»", bik: "HSBKKZKX", director_name: "Иванов И. И.", director_position: "Директор" };
const data = (items: DocData["items"], fields: DocData["fields"] = {}, vat = false): DocData => ({ company: company(vat), client, items, fields });

describe("document arithmetic by type", () => {
  it("invoice/АВР keep the legacy numbers (VAT included in the total)", () => {
    const items = [
      { name: "A", unit: "шт", quantity: "3", unit_price: "333.33" },
      { name: "B", unit: "шт", quantity: "1.5", unit_price: "1000" },
    ];
    for (const vat of [false, true]) {
      const legacy = computeTotals(items, vat ? "12" : 0);
      for (const t of ["invoice", "avr"]) {
        const d = computeDoc(items, company(vat), t);
        expect(d.total).toBe(legacy.total);
        expect(d.vat).toBe(legacy.vat);
        expect(d.withoutVat).toBe(legacy.withoutVat);
      }
    }
  });
  it("счёт-фактура: per-item rates, Без НДС, VAT on top", () => {
    const items = [
      { name: "A", unit: "шт", quantity: "2", unit_price: "1000", vat_rate: "12" },
      { name: "B", unit: "шт", quantity: "1", unit_price: "500", vat_rate: "none" },
    ];
    const inc = computeDoc(items, company(false), "esf", { vat_mode: "included" });
    expect(inc.lines[0].vat).toBe("214.29");
    expect(inc.lines[0].net).toBe("1785.71");
    expect(inc.lines[1].vat).toBe("0.00");
    expect(inc.total).toBe("2500.00");
    expect(inc.vat).toBe("214.29");
    expect(inc.withoutVat).toBe("2285.71");
    const top = computeDoc(items, company(false), "esf", { vat_mode: "on_top" });
    expect(top.lines[0].gross).toBe("2240.00");
    expect(top.total).toBe("2740.00");
    expect(top.vat).toBe("240.00");
    expect(top.withoutVat).toBe("2500.00");
    expect(vatOnTop("100.05", 12)).toBe("12.01");
  });
  it("company default rate is used when the item has none", () => {
    const d = computeDoc([{ name: "A", unit: "шт", quantity: "1", unit_price: "1120" }], company(true), "waybill");
    expect(d.lines[0].rate).toBe("12");
    expect(d.vat).toBe("120.00");
    const n = computeDoc([{ name: "A", unit: "шт", quantity: "1", unit_price: "1120" }], company(false), "waybill");
    expect(n.lines[0].rate).toBe("none");
  });
  it("накладная: totals use the released quantity, requested is independent", () => {
    const d = computeDoc(
      [
        { name: "A", unit: "шт", quantity: "2", qty_requested: "5", unit_price: "100" },
        { name: "B", unit: "шт", quantity: "1.5", qty_requested: "1.5", unit_price: "10" },
      ],
      company(),
      "waybill",
    );
    expect(d.totalQty).toBe("3.5");
    expect(d.totalQtyRequested).toBe("6.5");
    expect(d.total).toBe("215.00");
  });
  it("quantity in words", () => {
    expect(quantityInWords("3")).toBe("три");
    expect(quantityInWords("21", true)).toBe("Двадцать один");
    expect(quantityInWords("2.5")).toBe("две целых пять десятых");
    expect(quantityInWords("1.25")).toBe("одна целая двадцать пять сотых");
  });
});

describe("context variables by type", () => {
  it("АВР: work date per item, dash by default, signatures from the cards", () => {
    const ctx = buildContext({
      docType: "avr",
      number: "5",
      date: "2026-12-15",
      data: data([
        { name: "Работа 1", unit: "усл", quantity: "1", unit_price: "100", work_date: "2026-12-10" },
        { name: "Работа 2", unit: "усл", quantity: "1", unit_price: "100" },
      ]),
    });
    expect(ctx.items[0].work_date.text).toBe("10.12.2026");
    expect(ctx.items[1].work_date.text).toBe("-");
    expect(ctx.items[0].report_info.text).toBe("-");
    expect(ctx.vars.executor_name.text).toBe("Хапизов С. Н.");
    expect(ctx.vars.client_signer_name.text).toBe("Иванов И. И.");
    expect(ctx.vars.stock_info.text).toBe("Запасы заказчика не использовались");
  });
  it("счёт-фактура: turnover date is never replaced by the document date; consignor/consignee from cards", () => {
    const ctx = buildContext({ docType: "esf", number: "7", date: "2026-12-15", data: data([{ name: "A", unit: "шт", quantity: "1", unit_price: "10" }], { turnover_date: "" }) });
    expect(ctx.vars.turnover_date.text).toBe("");
    expect(ctx.vars.consignor.text).toBe("040913501254, ИП 13 Sep, Талгарский район, Амангельды, ул. Талғар 1");
    expect(ctx.vars.consignee.text).toBe("987654321098, ТОО «Клиент», г. Астана, пр. Мангилик Ел, 5");
    expect(ctx.vars.poa.text).toBe("Без доверенности");
    expect(ctx.items[0].vat_rate.text).toBe("Без НДС");
    expect(ctx.items[0].vat.text).toBe("");
    const ctx2 = buildContext({ docType: "esf", number: "7", date: "2026-12-15", data: data([{ name: "A", unit: "шт", quantity: "1", unit_price: "10" }], { turnover_date: "2026-12-01", consignee: "Склад" }) });
    expect(ctx2.vars.turnover_date.text).toBe("01.12.2026");
    expect(ctx2.vars.consignee.text).toBe("Склад");
  });
  it("накладная: quantity words, ТТН and доверенность", () => {
    const ctx = buildContext({
      docType: "waybill",
      number: "8",
      date: "2026-12-15",
      data: data([{ name: "A", unit: "шт", quantity: "3", qty_requested: "4", unit_price: "10" }], { ttn_number: "12", ttn_date: "2026-12-14", poa_number: "5" }),
    });
    expect(ctx.vars.total_quantity_words.text).toBe("три");
    expect(ctx.vars.ttn.text).toBe("№12 от 14.12.2026");
    expect(ctx.vars.poa.text).toBe("№5");
    expect(ctx.items[0].qty_requested.text).toBe("4");
    expect(ctx.items[0].quantity.text).toBe("3");
    expect(ctx.vars.accountant_name.text).toBe("не предусмотрен");
  });
  it("every schema variable is produced by the context", () => {
    for (const t of MAIN_DOC_TYPES) {
      const ctx = buildContext({ docType: t, number: "1", date: "2026-12-15", data: data([{ name: "A", unit: "шт", quantity: "1", unit_price: "10" }]) });
      for (const v of variablesFor(t)) expect(ctx.vars[v.key], `${t}: ${v.key}`).toBeDefined();
      for (const k of schemaFor(t).itemVariables) expect(ctx.items[0][k], `${t}: item.${k}`).toBeDefined();
      for (const k of schemaFor(t).expectedVariables) expect(allKnownVariables().has(k), k).toBe(true);
    }
  });
});

describe("checks by type", () => {
  const base = { date: "2026-12-15", client, company: company() as unknown as Record<string, string>, fields: {} };
  it("счёт-фактура requires the turnover date and the buyer BIN", () => {
    const r = checkDocument({ ...base, doc_type: "esf", client: { name: "X" }, items: [{ name: "A", quantity: "1", unit_price: "1" }] }, { forGenerate: true });
    expect(r.errors.join("|")).toMatch(/Дата совершения оборота/);
    expect(r.errors.join("|")).toMatch(/ИИН\/БИН/);
  });
  it("накладная requires «подлежит отпуску» separately", () => {
    const r = checkDocument({ ...base, doc_type: "waybill", items: [{ name: "A", quantity: "1", unit_price: "1" }] }, { forGenerate: true });
    expect(r.errors.join("|")).toMatch(/подлежит отпуску/);
    const ok = checkDocument({ ...base, doc_type: "waybill", items: [{ name: "A", quantity: "1", qty_requested: "1", unit_price: "1" }] }, { forGenerate: true });
    expect(ok.errors).toEqual([]);
  });
  it("empty company requisites are warned about, not invented", () => {
    const r = checkDocument({ ...base, doc_type: "esf", company: { ...base.company, iik: "" }, fields: { turnover_date: "2026-12-15" }, items: [{ name: "A", quantity: "1", unit_price: "1" }] }, { forGenerate: true });
    expect(r.errors).toEqual([]);
    expect(r.warnings.join("|")).toMatch(/ИИК/);
  });
});
