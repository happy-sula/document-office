import { amountInWords, formatMoney, formatQty, integerWords, lineAmount, normalizeMoney, normalizeQty, quantityInWords, sumAmounts, sumQty, vatIncluded, vatOnTop } from "./money";
import { effectiveVatRate, schemaFor, vatRateLabel } from "@/lib/docSchemas";
import { longRuDate, ruDate } from "./dates";
import { docTypeLabel } from "@/lib/doctypes";
import type { RenderContext, VarMap } from "./templates/types";

export type CompanySnap = {
  id: string;
  full_name: string;
  short_name: string;
  nickname: string;
  legal_form: string;
  bin: string;
  legal_address: string;
  actual_address: string;
  phone: string;
  email: string;
  bank_name: string;
  bik: string;
  iik: string;
  kbe: string;
  knp: string;
  director_name: string;
  director_position: string;
  signer_name: string;
  signer_basis: string;
  vat_payer: boolean;
  vat_rate: string;
};
export type ClientSnap = {
  id?: string | null;
  name: string;
  bin: string;
  address: string;
  phone?: string;
  email?: string;
  bank_name?: string;
  bik?: string;
  iik?: string;
  kbe?: string;
  director_name?: string;
  director_position?: string;
};
export type Item = {
  name: string;
  code?: string;
  unit: string;
  quantity: string;
  unit_price: string;
  work_date?: string;
  report_info?: string;
  qty_requested?: string;
  vat_rate?: string;
  excise_rate?: string;
  excise_amount?: string;
};
export type DocFields = {
  contract?: string;
  basis?: string;
  work_date_mode?: "current" | "manual" | "dash";
  work_date?: string;
  notes?: string;
  title?: string;
  [key: string]: string | undefined;
};
export type DocData = {
  company: CompanySnap;
  client: ClientSnap;
  items: Item[];
  fields: DocFields;
  extra?: Record<string, string>;
};

/** Legacy totals (company VAT "in total"); kept for callers that only know a rate. */
export function computeTotals(items: Item[], vatRate: string | number) {
  const lines = items.map((it) => ({ ...it, quantity: normalizeQty(it.quantity || "0"), unit_price: normalizeMoney(it.unit_price || "0"), amount: lineAmount(it.quantity || "0", it.unit_price || "0") }));
  const total = sumAmounts(lines.map((l) => l.amount));
  const vat = vatIncluded(total, vatRate || 0);
  return { lines, total, vat, totalQty: sumQty(lines.map((l) => l.quantity)), withoutVat: normalizeMoney(sumAmounts([total, "-" + vat])) };
}

export type CalcLine = Item & { amount: string; rate: string; net: string; vat: string; gross: string; excise: string };
export type DocCalc = {
  lines: CalcLine[];
  total: string; // gross, with VAT
  vat: string;
  withoutVat: string;
  totalQty: string;
  totalQtyRequested: string;
  totalExcise: string;
  /** one rate for all lines, or null */
  commonRate: string | null;
};

/**
 * Document arithmetic by type. Invoice/АВР (company VAT policy, prices include VAT) give exactly the legacy
 * numbers. Накладная/счёт-фактура take the VAT rate of each line ("" = company default, "none" = Без НДС)
 * and the document mode: prices with VAT included (default) or VAT on top.
 */
export function computeDoc(items: Item[], company: Pick<CompanySnap, "vat_payer" | "vat_rate">, docType: string, fields: DocFields = {}): DocCalc {
  const schema = schemaFor(docType);
  const perItem = schema.vat === "per_item";
  const onTop = perItem && fields.vat_mode === "on_top";
  const base = items.map((it) => {
    const quantity = normalizeQty(it.quantity || "0");
    const unit_price = normalizeMoney(it.unit_price || "0");
    const amount = lineAmount(it.quantity || "0", it.unit_price || "0");
    const rate = effectiveVatRate(perItem ? it.vat_rate : "", company);
    return { ...it, quantity, unit_price, amount, rate };
  });
  const rates = new Set(base.map((l) => l.rate));
  const commonRate = rates.size === 1 ? [...rates][0] : rates.size === 0 ? effectiveVatRate("", company) : null;
  const lines: CalcLine[] = base.map((l) => {
    const r = l.rate === "none" ? "0" : l.rate;
    let net: string, vat: string, gross: string;
    if (onTop) {
      net = l.amount;
      vat = vatOnTop(l.amount, r);
      gross = sumAmounts([net, vat]);
    } else {
      gross = l.amount;
      vat = vatIncluded(l.amount, r);
      net = normalizeMoney(sumAmounts([gross, "-" + vat]));
    }
    const excise = (l.excise_amount || "").trim() ? normalizeMoney(l.excise_amount!) : "";
    return { ...l, net, vat, gross, excise };
  });
  let total = sumAmounts(lines.map((l) => l.gross));
  let vat = sumAmounts(lines.map((l) => l.vat));
  // Legacy and single-rate "included" documents: VAT from the total (identical to the previous calculation)
  if (!onTop && commonRate !== null) vat = vatIncluded(total, commonRate === "none" ? 0 : commonRate);
  total = normalizeMoney(total);
  return {
    lines,
    total,
    vat: normalizeMoney(vat),
    withoutVat: normalizeMoney(sumAmounts([total, "-" + vat])),
    totalQty: sumQty(lines.map((l) => l.quantity)),
    totalQtyRequested: sumQty(lines.map((l) => normalizeQty((l.qty_requested || "").trim() || "0"))),
    totalExcise: normalizeMoney(sumAmounts(lines.map((l) => l.excise || "0"))),
    commonRate,
  };
}

/** "Хапизов Сабит Нурланович" -> "Хапизов С. Н." */
export function shortFio(full: string): string {
  const p = full.trim().split(/\s+/);
  if (p.length < 2) return full.trim();
  if (p.slice(1).every((x) => /^[А-ЯӘҒҚҢӨҰҮҺІA-Z]\.$/.test(x))) return full.trim();
  return `${p[0]} ${p.slice(1, 3).map((x) => x[0].toUpperCase() + ".").join(" ")}`;
}

/** Party line used by forms: "БИН, наименование, адрес" (empty parts are skipped). */
export function partyLine(bin: string | undefined, name: string | undefined, address: string | undefined): string {
  return [bin, name, address].map((x) => (x || "").trim()).filter(Boolean).join(", ");
}

/** Values used when a document field is left empty (see FieldDef.fallbackFrom). */
export function fallbackSource(key: string, c: Partial<CompanySnap>, cl: Partial<ClientSnap>): string {
  switch (key) {
    case "company.director_position":
      return c.director_position || "";
    case "company.signer_short":
      return shortFio(c.signer_name || c.director_name || "");
    case "company.line":
      return partyLine(c.bin, c.full_name, c.legal_address);
    case "client.director_position":
      return cl.director_position || "";
    case "client.director_name":
      return cl.director_name || "";
    case "client.address":
      return cl.address || "";
    case "client.line":
      return partyLine(cl.bin, cl.name, cl.address);
    case "client.name":
      return cl.name || "";
    default:
      return "";
  }
}

export function buildContext(opts: { docType: string; number: string; date: string; data: DocData }): RenderContext {
  const { data } = opts;
  const c = data.company;
  const cl = data.client;
  const f = data.fields || {};
  const schema = schemaFor(opts.docType);
  const t = computeDoc(data.items || [], c, opts.docType, f);
  // «Дата выполнения работ» по умолчанию «-»; дата документа — только если выбрано явно
  const workDate = f.work_date_mode === "current" ? ruDate(opts.date) : f.work_date_mode === "manual" ? ruDate(f.work_date || "") || "-" : "-";
  const txt = (s: string | undefined | null): { text: string } => ({ text: s ?? "" });
  const money = (v: string) => ({ text: formatMoney(v), number: v });
  const vars: VarMap = {
    document_number: txt(opts.number),
    document_date: txt(ruDate(opts.date)),
    document_date_long: txt(longRuDate(opts.date)),
    document_year: txt(opts.date.slice(0, 4)),
    document_type: txt(docTypeLabel(opts.docType)),
    document_title: txt(f.title || `${docTypeLabel(opts.docType, "fileLabel")} №${opts.number} от ${ruDate(opts.date)}`),
    work_date: txt(workDate),
    contract: txt(f.contract || "Без договора"),
    basis: txt(f.basis || f.contract || "Без договора"),
    contract_subject: txt(f.contract_subject),
    payment_terms: txt(f.payment_terms),
    deadline: txt(f.deadline),
    liability: txt(f.liability),
    notes: txt(f.notes),
    company_name: txt(c.full_name),
    company_short_name: txt(c.short_name),
    company_legal_form: txt(c.legal_form),
    company_bin: txt(c.bin),
    company_address: txt(c.legal_address),
    company_actual_address: txt(c.actual_address || c.legal_address),
    company_phone: txt(c.phone),
    company_email: txt(c.email),
    company_bank: txt(c.bank_name),
    company_bik: txt(c.bik),
    company_iik: txt(c.iik),
    company_kbe: txt(c.kbe),
    company_knp: txt(c.knp),
    company_nickname: txt(c.nickname),
    company_line: txt(partyLine(c.bin, c.full_name, c.legal_address)),
    director_name: txt(c.director_name),
    director_position: txt(c.director_position),
    signer_name: txt(c.signer_name || c.director_name),
    signer_short: txt(shortFio(c.signer_name || c.director_name || "")),
    signer_basis: txt(c.signer_basis),
    client_name: txt(cl.name),
    client_bin: txt(cl.bin),
    client_address: txt(cl.address),
    client_phone: txt(cl.phone),
    client_email: txt(cl.email),
    client_bank: txt(cl.bank_name),
    client_bik: txt(cl.bik),
    client_iik: txt(cl.iik),
    client_kbe: txt(cl.kbe),
    client_director: txt(cl.director_name),
    client_director_position: txt(cl.director_position),
    client_line: txt(partyLine(cl.bin, cl.name, cl.address)),
    items_count: { text: String(t.lines.length), number: String(t.lines.length) },
    total_quantity: { text: formatQty(t.totalQty), number: t.totalQty },
    total_quantity_words: txt(quantityInWords(t.totalQty)),
    total_quantity_words_cap: txt(quantityInWords(t.totalQty, true)),
    total_qty_requested: { text: formatQty(t.totalQtyRequested), number: t.totalQtyRequested },
    total_amount: money(t.total),
    vat_amount: money(t.vat),
    total_without_vat: money(t.withoutVat),
    total_excise: t.lines.some((l) => l.excise) ? money(t.totalExcise) : txt(""),
    vat_rate_label: txt(t.commonRate === null ? "" : vatRateLabel(t.commonRate)),
    amount_words: txt(amountInWords(t.total)),
    amount_words_cap: txt(amountInWords(t.total, { capitalize: true })),
    amount_int_words: txt(integerWords(t.total)),
  };
  const first = t.lines[0];
  vars.service_name = txt(first?.name);
  vars.quantity = first ? { text: formatQty(first.quantity), number: first.quantity } : txt("");
  vars.unit = txt(first?.unit);
  vars.unit_price = first ? { text: formatMoney(first.unit_price), number: first.unit_price } : txt("");

  // Type-specific document fields: the entered value, else the field's fallback (company/client card or fixed text).
  for (const b of schema.blocks) {
    for (const fd of b.fields) {
      if (fd.key in vars && fd.key !== "payment_terms") continue;
      const raw = (f[fd.key] || "").trim();
      let v = raw || (fd.fallbackFrom ? fallbackSource(fd.fallbackFrom, c, cl) : "") || fd.fallback || "";
      if (fd.kind === "date") v = ruDate(raw);
      vars[fd.key] = txt(v);
    }
  }
  // composite fields
  const ttn = [f.ttn_number ? `№${f.ttn_number}` : "", f.ttn_date ? `от ${ruDate(f.ttn_date)}` : ""].filter(Boolean).join(" ");
  if (schema.id === "waybill") {
    vars.ttn = txt(ttn);
    vars.poa = txt([f.poa_number ? `№${f.poa_number}` : "", f.poa_date ? `от ${ruDate(f.poa_date)}` : ""].filter(Boolean).join(" "));
  }
  for (const [k, v] of Object.entries(data.extra || {})) if (/^[a-z_][a-z0-9_]*$/i.test(k) && !(k in vars)) vars[k] = txt(v);

  const perItem = schema.vat === "per_item";
  const items: VarMap[] = t.lines.map((l, i) => ({
    index: { text: String(i + 1), number: String(i + 1) },
    name: txt(l.name),
    code: txt(l.code),
    unit: txt(l.unit),
    quantity: { text: formatQty(l.quantity), number: l.quantity },
    qty_requested: (l.qty_requested || "").trim() ? { text: formatQty(l.qty_requested!), number: normalizeQty(l.qty_requested!) } : txt(""),
    unit_price: money(l.unit_price),
    amount: money(l.amount),
    amount_net: money(l.net),
    amount_gross: money(l.gross),
    vat_rate: txt(vatRateLabel(l.rate)),
    // «Без НДС»: the VAT amount cell stays empty instead of a misleading 0,00
    vat: l.rate === "none" && perItem ? txt("") : money(l.vat),
    excise_rate: txt(l.excise_rate),
    excise: l.excise ? money(l.excise) : txt(""),
    work_date: txt(l.work_date ? ruDate(l.work_date) : workDate),
    // АВР Р-1: an empty «Сведения об отчёте» prints «-», as the old templates had it typed in the row
    report_info: txt((l.report_info || "").trim() || (schema.id === "avr" ? "-" : "")),
  }));
  return { vars, items };
}
