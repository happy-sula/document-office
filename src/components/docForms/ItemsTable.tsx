"use client";

import { computeDoc, type DocCalc } from "@/server/context";
import { schemaFor, VAT_RATE_OPTIONS, type ItemColumn } from "@/lib/docSchemas";
import { fmtMoney } from "@/lib/client";
import { Button, Input, Select, Textarea, cx } from "../ui";

export type FormItem = Record<string, string> & { name: string; unit: string; quantity: string; unit_price: string };

/** A new row of a document type (each type has its own columns). */
export function emptyItem(docType: string): FormItem {
  const s = schemaFor(docType);
  const it: FormItem = { name: "", unit: "шт", quantity: "1", unit_price: "" };
  for (const c of s.itemColumns) if (!(c.key in it) && c.kind !== "computed") it[c.key] = c.key === "qty_requested" ? "1" : "";
  return it;
}

const clean = (v: string | undefined) => String(v ?? "").replace(/\s/g, "").replace(",", ".");

/** Same arithmetic as the server (src/server/context.ts); invalid numbers count as 0 while typing. */
export function calcItems(docType: string, items: FormItem[], company: { vat_payer?: boolean; vat_rate?: string } | null | undefined, fields: Record<string, string | undefined>): DocCalc | null {
  try {
    const safe = items.map((it) => {
      const q = clean(it.quantity);
      const p = clean(it.unit_price);
      const e = clean(it.excise_amount);
      return {
        ...it,
        quantity: /^\d+(\.\d+)?$/.test(q) ? q : "0",
        unit_price: /^\d+(\.\d+)?$/.test(p) ? p : "0",
        qty_requested: /^\d+(\.\d+)?$/.test(clean(it.qty_requested)) ? clean(it.qty_requested) : "",
        excise_amount: /^\d+(\.\d+)?$/.test(e) ? e : "",
      };
    });
    return computeDoc(safe, { vat_payer: Boolean(company?.vat_payer), vat_rate: String(company?.vat_rate ?? "0") }, docType, fields);
  } catch {
    return null;
  }
}

function cellValue(c: ItemColumn, calc: DocCalc | null, i: number) {
  const l = calc?.lines[i];
  if (!l) return "—";
  if (c.key === "amount_gross") return fmtMoney(l.gross, false);
  if (c.key === "amount_net") return fmtMoney(l.net, false);
  if (c.key === "vat") return l.rate === "none" ? "—" : fmtMoney(l.vat, false);
  return fmtMoney(l.amount, false);
}

/** Positions table of a document type: its own columns, unlimited rows, live totals. */
export function ItemsTable({
  docType,
  items,
  onChange,
  company,
  fields,
  disabled,
}: {
  docType: string;
  items: FormItem[];
  onChange: (items: FormItem[]) => void;
  company: { vat_payer?: boolean; vat_rate?: string } | null | undefined;
  fields: Record<string, string | undefined>;
  disabled?: boolean;
}) {
  const s = schemaFor(docType);
  const cols = s.itemColumns;
  const calc = calcItems(docType, items, company, fields);
  const grid = `28px ${cols.map((c) => c.width).join(" ")} 28px`;
  const set = (i: number, k: string, v: string) => onChange(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const perItemVat = s.vat === "per_item";
  const hasQtyReq = cols.some((c) => c.key === "qty_requested");

  const editor = (c: ItemColumn, it: FormItem, i: number) => {
    const v = it[c.key] ?? "";
    switch (c.kind) {
      case "computed":
        return <span className="block py-2 text-right text-sm font-medium tabular">{cellValue(c, calc, i)}</span>;
      case "textarea":
        return <Textarea rows={1} className="min-h-9 py-1.5" placeholder={c.placeholder} value={v} disabled={disabled} onChange={(e) => set(i, c.key, e.target.value)} />;
      case "date":
        return <Input type="date" value={v} disabled={disabled} onChange={(e) => set(i, c.key, e.target.value)} />;
      case "vat_rate":
        return (
          <Select value={v} disabled={disabled} onChange={(e) => set(i, c.key, e.target.value)}>
            {VAT_RATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        );
      case "qty":
      case "money":
        return <Input inputMode="decimal" className="text-right tabular" placeholder={c.placeholder ?? "0"} value={v} disabled={disabled} onChange={(e) => set(i, c.key, e.target.value)} />;
      default:
        return <Input placeholder={c.placeholder} value={v} disabled={disabled} onChange={(e) => set(i, c.key, e.target.value)} />;
    }
  };

  return (
    <div className="p-2 sm:p-4">
      <div className="overflow-x-auto">
        <div className="min-w-0 lg:min-w-[720px]">
          <div className="hidden gap-2 px-1 pb-1 text-xs text-muted lg:grid" style={{ gridTemplateColumns: grid }}>
            <span>№</span>
            {cols.map((c) => (
              <span key={c.key} className={cx(["qty", "money", "computed"].includes(c.kind) && "text-right")}>
                {c.label}
              </span>
            ))}
            <span />
          </div>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div key={i} className="rounded-md border border-line p-2 lg:grid lg:items-start lg:gap-2 lg:border-0 lg:p-0 lg:px-1" style={{ gridTemplateColumns: grid }}>
                <span className="hidden py-2 text-sm text-muted lg:block">{i + 1}</span>
                <div className="mb-1 flex items-center justify-between text-xs text-muted lg:hidden">
                  <span>Позиция {i + 1}</span>
                </div>
                {cols.map((c) => (
                  <div key={c.key} className={cx("mb-2 lg:mb-0", c.kind === "textarea" && "lg:col-span-1")}>
                    <span className="mb-0.5 block text-xs text-muted lg:hidden">{c.label}</span>
                    {editor(c, it, i)}
                  </div>
                ))}
                <button
                  type="button"
                  className="py-2 text-sm text-muted hover:text-red-600 disabled:opacity-40"
                  title="Удалить строку"
                  disabled={disabled}
                  onClick={() => onChange(items.length > 1 ? items.filter((_, j) => j !== i) : [emptyItem(docType)])}
                >
                  ✕<span className="lg:hidden"> удалить строку</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line px-1 pt-3 text-sm">
        <Button size="sm" disabled={disabled} onClick={() => onChange([...items, emptyItem(docType)])}>
          + Строка
        </Button>
        <div className="flex flex-wrap justify-end gap-x-6 gap-y-1">
          {hasQtyReq && calc && (
            <span className="text-muted">
              Кол-во: к отпуску {calc.totalQtyRequested.replace(".", ",")} · отпущено {calc.totalQty.replace(".", ",")}
            </span>
          )}
          {calc && (perItemVat || Number(calc.vat) > 0) && <span className="text-muted">Без НДС: {fmtMoney(calc.withoutVat, false)}</span>}
          {calc && (perItemVat || Number(calc.vat) > 0) && <span className="text-muted">НДС: {fmtMoney(calc.vat, false)}</span>}
          {calc && calc.lines.some((l) => l.excise) && <span className="text-muted">Акциз: {fmtMoney(calc.totalExcise, false)}</span>}
          <span>
            Итого: <b className="tabular">{calc ? fmtMoney(calc.total) : "—"}</b>
          </span>
        </div>
      </div>
    </div>
  );
}

/** Read-only positions of a document with the columns of its type. */
export function ItemsView({ docType, items, company, fields }: { docType: string; items: FormItem[]; company?: { vat_payer?: boolean; vat_rate?: string } | null; fields: Record<string, string | undefined> }) {
  const s = schemaFor(docType);
  const calc = calcItems(docType, items, company, fields);
  const show = (c: ItemColumn, it: FormItem, i: number) => {
    if (c.kind === "computed") return cellValue(c, calc, i);
    const v = it[c.key] ?? "";
    if (c.kind === "money") return v ? fmtMoney(v, false) : "—";
    if (c.kind === "date") return v ? v.split("-").reverse().join(".") : c.key === "work_date" ? "по документу" : "—";
    if (c.kind === "vat_rate") return calc?.lines[i] ? (calc.lines[i].rate === "none" ? "Без НДС" : `${calc.lines[i].rate}%`) : v;
    return v || "—";
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-surface text-left text-xs text-muted">
          <tr>
            <th className="px-3 py-2">№</th>
            {s.itemColumns.map((c) => (
              <th key={c.key} className={cx("px-3 py-2", ["qty", "money", "computed"].includes(c.kind) && "text-right")}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i} className="border-t border-line align-top">
              <td className="px-3 py-2">{i + 1}</td>
              {s.itemColumns.map((c) => (
                <td key={c.key} className={cx("px-3 py-2", ["qty", "money", "computed"].includes(c.kind) && "text-right tabular", c.key === "name" && "whitespace-pre-wrap break-words")}>
                  {show(c, it, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {calc && (
          <tfoot className="border-t border-line text-sm">
            <tr>
              <td className="px-3 py-2 text-right text-muted" colSpan={s.itemColumns.length}>
                {Number(calc.vat) > 0 || s.vat === "per_item" ? `Без НДС ${fmtMoney(calc.withoutVat, false)} · НДС ${fmtMoney(calc.vat, false)} · ` : ""}Итого
              </td>
              <td className="px-3 py-2 text-right font-medium tabular">{fmtMoney(calc.total, false)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
