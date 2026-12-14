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
export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  contractor: "Подрядчик",
  materials: "Материалы",
  delivery: "Доставка",
  courier: "Курьер",
  packaging: "Упаковка",
  commission: "Комиссия",
  additional: "Доп. расходы",
  other: "Прочее",
};
export const ORDER_STATUS_LABELS: Record<string, string> = {
  new: "Новый",
  pricing: "Расчёт стоимости",
  awaiting_payment: "Ожидает оплаты",
  paid: "Оплачен / предоплачен",
  production: "В производстве",
  review: "На проверке",
  ready: "Готов",
  delivered: "Передан клиенту",
  closed: "Закрыт",
  cancelled: "Отменён",
};
export const COUNTERPARTY_ROLE_LABELS: Record<string, string> = { client: "Клиент", contractor: "Подрядчик", supplier: "Поставщик" };
export const AVR_LABELS: Record<string, string> = { none: "Нет АВР", created: "АВР создан", signed: "АВР подписан", na: "—" };

/** Template variables available in documents. */
export const VARIABLES: { key: string; label: string; group: string }[] = [
  { key: "document_number", label: "Номер документа", group: "Документ" },
  { key: "document_date", label: "Дата документа (ДД.ММ.ГГГГ)", group: "Документ" },
  { key: "document_date_long", label: "Дата прописью («10» декабря 2026 г.)", group: "Документ" },
  { key: "document_title", label: "Название документа", group: "Документ" },
  { key: "work_date", label: "Дата выполнения работ (АВР)", group: "Документ" },
  { key: "contract", label: "Договор (номер/«Без договора»)", group: "Документ" },
  { key: "basis", label: "Основание", group: "Документ" },
  { key: "contract_subject", label: "Предмет договора", group: "Договор" },
  { key: "payment_terms", label: "Порядок оплаты", group: "Договор" },
  { key: "deadline", label: "Сроки", group: "Договор" },
  { key: "liability", label: "Ответственность", group: "Договор" },
  { key: "notes", label: "Примечание", group: "Документ" },
  { key: "company_name", label: "Компания: полное наименование", group: "Компания" },
  { key: "company_short_name", label: "Компания: краткое наименование", group: "Компания" },
  { key: "company_bin", label: "Компания: ИИН/БИН", group: "Компания" },
  { key: "company_address", label: "Компания: юр. адрес", group: "Компания" },
  { key: "company_actual_address", label: "Компания: факт. адрес", group: "Компания" },
  { key: "company_phone", label: "Компания: телефон", group: "Компания" },
  { key: "company_email", label: "Компания: email", group: "Компания" },
  { key: "company_bank", label: "Компания: банк", group: "Компания" },
  { key: "company_bik", label: "Компания: БИК", group: "Компания" },
  { key: "company_iik", label: "Компания: ИИК", group: "Компания" },
  { key: "company_kbe", label: "Компания: Кбе", group: "Компания" },
  { key: "company_knp", label: "Компания: КНП", group: "Компания" },
  { key: "company_nickname", label: "Компания: никнейм", group: "Компания" },
  { key: "director_name", label: "Руководитель", group: "Компания" },
  { key: "director_position", label: "Должность руководителя", group: "Компания" },
  { key: "signer_name", label: "Подписант", group: "Компания" },
  { key: "signer_short", label: "Подписант кратко (Фамилия И. О.)", group: "Компания" },
  { key: "signer_basis", label: "Основание полномочий", group: "Компания" },
  { key: "client_name", label: "Заказчик: наименование", group: "Заказчик" },
  { key: "client_bin", label: "Заказчик: ИИН/БИН", group: "Заказчик" },
  { key: "client_address", label: "Заказчик: адрес", group: "Заказчик" },
  { key: "client_phone", label: "Заказчик: телефон", group: "Заказчик" },
  { key: "client_email", label: "Заказчик: email", group: "Заказчик" },
  { key: "client_bank", label: "Заказчик: банк", group: "Заказчик" },
  { key: "client_bik", label: "Заказчик: БИК", group: "Заказчик" },
  { key: "client_iik", label: "Заказчик: ИИК", group: "Заказчик" },
  { key: "client_director", label: "Заказчик: руководитель", group: "Заказчик" },
  { key: "service_name", label: "Первая позиция: наименование", group: "Позиции" },
  { key: "quantity", label: "Первая позиция: количество", group: "Позиции" },
  { key: "unit", label: "Первая позиция: ед. изм.", group: "Позиции" },
  { key: "unit_price", label: "Первая позиция: цена", group: "Позиции" },
  { key: "items_count", label: "Количество позиций", group: "Итоги" },
  { key: "total_quantity", label: "Итого количество", group: "Итоги" },
  { key: "total_amount", label: "Итоговая сумма", group: "Итоги" },
  { key: "vat_amount", label: "В том числе НДС", group: "Итоги" },
  { key: "total_without_vat", label: "Сумма без НДС", group: "Итоги" },
  { key: "amount_words", label: "Сумма прописью (… тенге 00 тиын)", group: "Итоги" },
  { key: "amount_words_cap", label: "Сумма прописью с заглавной", group: "Итоги" },
  { key: "amount_int_words", label: "Сумма прописью без тенге", group: "Итоги" },
];

export const ITEM_FIELDS: { key: string; label: string }[] = [
  { key: "item.index", label: "№ п/п" },
  { key: "item.code", label: "Код" },
  { key: "item.name", label: "Наименование" },
  { key: "item.work_date", label: "Дата выполнения" },
  { key: "item.unit", label: "Ед. изм." },
  { key: "item.quantity", label: "Количество" },
  { key: "item.unit_price", label: "Цена" },
  { key: "item.amount", label: "Сумма" },
];
