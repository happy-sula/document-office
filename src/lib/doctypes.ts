import { COMMON_VARIABLES, DOC_SCHEMAS, ITEM_VARIABLE_LABELS } from "./docSchemas";

export const DOC_TYPES = [
  { id: "invoice", label: "Счёт на оплату", plural: "Счета на оплату", short: "Счёт", fileLabel: "Счёт на оплату" },
  { id: "avr", label: "АВР", plural: "АВР", short: "АВР", fileLabel: "АВР" },
  { id: "waybill", label: "Накладная", plural: "Накладные", short: "Накладная", fileLabel: "Накладная" },
  { id: "contract", label: "Договор", plural: "Договоры", short: "Договор", fileLabel: "Договор" },
  { id: "offer", label: "Коммерческое предложение", plural: "Коммерческие предложения", short: "КП", fileLabel: "КП" },
  { id: "esf", label: "Счёт-фактура", plural: "Счета-фактуры", short: "СФ", fileLabel: "Счёт-фактура" },
  { id: "other", label: "Другой документ", plural: "Другие документы", short: "Документ", fileLabel: "Документ" },
] as const;

export type DocType = (typeof DOC_TYPES)[number]["id"];
export const DOC_TYPE_IDS = DOC_TYPES.map((d) => d.id) as unknown as [DocType, ...DocType[]];

export function docTypeLabel(id: string, form: "label" | "plural" | "short" | "fileLabel" = "label"): string {
  const t = DOC_TYPES.find((d) => d.id === id);
  return t ? t[form] : id;
}

/** Guess a document type from a file name such as "АВР №110 от 09.12.2026 - ТОО X.xlsx" */
export function guessDocType(name: string): DocType | null {
  const n = name.toLowerCase();
  if (/сч[её]т[\s-]*фактур/.test(n) || /(?<![а-яёәіңғүұқөһa-z0-9])эсф(?![а-яёәіңғүұқөһa-z0-9])/.test(n)) return "esf";
  if (/сч[её]та? на оплату|^сч[её]т(?![а-яёәіңғүұқөһa-z0-9])|(?<![а-яёәіңғүұқөһa-z0-9])сч[её]т\s*№/.test(n)) return "invoice";
  if (/(?<![а-яёәіңғүұқөһa-z0-9])авр(?![а-яёәіңғүұқөһa-z0-9])|акт выполненных|акт оказанных/.test(n)) return "avr";
  if (/накладн/.test(n)) return "waybill";
  if (/договор/.test(n)) return "contract";
  if (/(?<![а-яёәіңғүұқөһa-z0-9])кп(?![а-яёәіңғүұқөһa-z0-9])|коммерческое предложение/.test(n)) return "offer";
  return null;
}

export const STATUSES = [
  { id: "draft", label: "Черновик", color: "gray" },
  { id: "created", label: "Создан", color: "blue" },
  { id: "sent", label: "Отправлен", color: "indigo" },
  { id: "awaiting_payment", label: "Ожидает оплаты", color: "amber" },
  { id: "paid", label: "Оплачен", color: "green" },
  { id: "cancelled", label: "Отменён", color: "red" },
  { id: "archived", label: "Архивный", color: "slate" },
] as const;
export type DocStatus = (typeof STATUSES)[number]["id"];
export const STATUS_IDS = STATUSES.map((s) => s.id) as unknown as [DocStatus, ...DocStatus[]];
/** Computed statuses (from payments and due date) shown alongside the stored ones. */
export const EFFECTIVE_STATUSES: Record<string, { label: string; color: string }> = {
  ...Object.fromEntries(STATUSES.map((s) => [s.id, { label: s.label, color: s.color }])),
  partial: { label: "Частично оплачен", color: "amber" },
  overdue: { label: "Просрочен", color: "red" },
};
export const statusLabel = (id: string) => EFFECTIVE_STATUSES[id]?.label ?? id;
export const statusColor = (id: string) => EFFECTIVE_STATUSES[id]?.color ?? "gray";

export const SYNC_LABELS: Record<string, string> = {
  not_synced: "Не в Drive",
  pending: "Ожидает",
  synced: "В Drive",
  error: "Ошибка",
  conflict: "Конфликт",
  imported: "Из Drive",
};

export const PAYMENT_LABELS: Record<string, string> = { unpaid: "Не оплачен", partial: "Частично", paid: "Оплачен", overpaid: "Переплата", na: "—" };
export const PAY_METHODS: Record<string, string> = { "": "—", cash: "Наличные", card: "Карта", transfer: "Безнал. перевод", kaspi: "Kaspi", other: "Другое" };
export const AVR_LABELS: Record<string, string> = { none: "Нет АВР", created: "АВР создан", signed: "АВР подписан", na: "—" };

/** Template variables of all document types (per-type lists: variablesFor() in docSchemas). */
export const VARIABLES: { key: string; label: string; group: string }[] = (() => {
  const seen = new Set<string>();
  return [...COMMON_VARIABLES, ...Object.values(DOC_SCHEMAS).flatMap((s) => s.variables)].filter((v) => !seen.has(v.key) && seen.add(v.key));
})();

export const ITEM_FIELDS: { key: string; label: string }[] = Object.entries(ITEM_VARIABLE_LABELS).map(([k, label]) => ({ key: `item.${k}`, label }));
