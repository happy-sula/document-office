import { amountInWords, formatMoney, formatQty, integerWords, lineAmount, normalizeMoney, normalizeQty, sumAmounts, sumQty, vatIncluded } from "./money";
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
  director_name?: string;
};
export type Item = { name: string; code?: string; unit: string; quantity: string; unit_price: string; work_date?: string };
export type DocFields = {
  contract?: string;
  basis?: string;
  work_date_mode?: "current" | "manual" | "dash";
  work_date?: string;
  contract_subject?: string;
  payment_terms?: string;
  deadline?: string;
  liability?: string;
  notes?: string;
  title?: string;
};
export type DocData = {
  company: CompanySnap;
  client: ClientSnap;
  items: Item[];
  fields: DocFields;
  extra?: Record<string, string>;
};

export function computeTotals(items: Item[], vatRate: string | number) {
  const lines = items.map((it) => ({ ...it, quantity: normalizeQty(it.quantity || "0"), unit_price: normalizeMoney(it.unit_price || "0"), amount: lineAmount(it.quantity || "0", it.unit_price || "0") }));
  const total = sumAmounts(lines.map((l) => l.amount));
  const vat = vatIncluded(total, vatRate || 0);
  return { lines, total, vat, totalQty: sumQty(lines.map((l) => l.quantity)), withoutVat: normalizeMoney(sumAmounts([total, "-" + vat])) };
}

/** "Хапизов Сабит Нурланович" -> "Хапизов С. Н." */
export function shortFio(full: string): string {
  const p = full.trim().split(/\s+/);
  if (p.length < 2) return full.trim();
  if (p.slice(1).every((x) => /^[А-ЯӘҒҚҢӨҰҮҺІA-Z]\.$/.test(x))) return full.trim();
  return `${p[0]} ${p.slice(1, 3).map((x) => x[0].toUpperCase() + ".").join(" ")}`;
}

export function buildContext(opts: { docType: string; number: string; date: string; data: DocData }): RenderContext {
  const { data } = opts;
  const c = data.company;
  const cl = data.client;
  const f = data.fields || {};
  const t = computeTotals(data.items || [], c.vat_payer ? c.vat_rate : 0);
  // «Дата выполнения работ» по умолчанию «-»; дата документа — только если выбрано явно
  const workDate = f.work_date_mode === "current" ? ruDate(opts.date) : f.work_date_mode === "manual" ? ruDate(f.work_date || "") || "-" : "-";
  const txt = (s: string | undefined | null): { text: string } => ({ text: s ?? "" });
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
    client_director: txt(cl.director_name),
    items_count: { text: String(t.lines.length), number: String(t.lines.length) },
    total_quantity: { text: formatQty(t.totalQty), number: t.totalQty },
    total_amount: { text: formatMoney(t.total), number: t.total },
    vat_amount: { text: formatMoney(t.vat), number: t.vat },
    total_without_vat: { text: formatMoney(t.withoutVat), number: t.withoutVat },
    amount_words: txt(amountInWords(t.total)),
    amount_words_cap: txt(amountInWords(t.total, { capitalize: true })),
    amount_int_words: txt(integerWords(t.total)),
  };
  const first = t.lines[0];
  vars.service_name = txt(first?.name);
  vars.quantity = first ? { text: formatQty(first.quantity), number: first.quantity } : txt("");
  vars.unit = txt(first?.unit);
  vars.unit_price = first ? { text: formatMoney(first.unit_price), number: first.unit_price } : txt("");
  for (const [k, v] of Object.entries(data.extra || {})) if (/^[a-z_][a-z0-9_]*$/i.test(k) && !(k in vars)) vars[k] = txt(v);

  const items: VarMap[] = t.lines.map((l, i) => ({
    index: { text: String(i + 1), number: String(i + 1) },
    name: txt(l.name),
    code: txt(l.code),
    unit: txt(l.unit),
    quantity: { text: formatQty(l.quantity), number: l.quantity },
    unit_price: { text: formatMoney(l.unit_price), number: l.unit_price },
    amount: { text: formatMoney(l.amount), number: l.amount },
    work_date: txt(l.work_date ? ruDate(l.work_date) : workDate),
  }));
  return { vars, items };
}
