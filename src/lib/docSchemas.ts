/**
 * Document schemas: one module per document type (Invoice, Act, DeliveryNote, TaxInvoice) on top of the
 * common engine. A schema decides which form blocks, party roles, item columns, checks, calculations and
 * template variables a document type has. Shared by the browser (forms, template editor) and the server
 * (validation, context, checks), so it must not import server code.
 */

export type FieldKind = "text" | "textarea" | "date" | "select";
export type FieldDef = {
  key: string;
  label: string;
  kind?: FieldKind;
  options?: { value: string; label: string }[];
  hint?: string;
  /** Shown as placeholder; the same value is used in the document when the field is left empty. */
  fallback?: string;
  /** Placeholder computed from the company/client (shown as "по умолчанию: …"); used when empty. */
  fallbackFrom?: string;
  /** Value put into a NEW document (the user sees and can change it). */
  initial?: string;
  required?: boolean;
  wide?: boolean;
  maxLength?: number;
};
export type BlockDef = { id: string; title: string; fields: FieldDef[]; note?: string };

export type ItemColumnKind = "text" | "textarea" | "qty" | "money" | "date" | "vat_rate" | "computed";
export type ItemColumn = {
  key: string;
  label: string;
  kind: ItemColumnKind;
  /** grid width in the form */
  width: string;
  required?: boolean;
  placeholder?: string;
};

export type ClientField = "name" | "bin" | "address" | "iik" | "bank_name" | "bik" | "kbe" | "director_name" | "director_position" | "phone" | "email";
export const CLIENT_FIELD_LABELS: Record<ClientField, string> = {
  name: "Наименование",
  bin: "ИИН/БИН",
  address: "Юридический адрес",
  iik: "ИИК",
  bank_name: "Банк",
  bik: "БИК",
  kbe: "Кбе",
  director_name: "Руководитель (ФИО)",
  director_position: "Должность руководителя",
  phone: "Телефон",
  email: "Email",
};
export type CompanyField = "full_name" | "bin" | "legal_address" | "iik" | "bank_name" | "bik" | "kbe" | "knp" | "director_name" | "director_position" | "signer_name";
export const COMPANY_FIELD_LABELS: Record<CompanyField, string> = {
  full_name: "Полное наименование",
  bin: "ИИН/БИН",
  legal_address: "Юридический адрес",
  iik: "ИИК",
  bank_name: "Банк",
  bik: "БИК",
  kbe: "Кбе",
  knp: "КНП",
  director_name: "Руководитель",
  director_position: "Должность руководителя",
  signer_name: "Подписант",
};

export type VatPolicy = "company" | "per_item";

export type VarDef = { key: string; label: string; group: string };

export type DocSchema = {
  id: string;
  /** module name from the spec */
  module: "Invoice" | "Act" | "DeliveryNote" | "TaxInvoice" | "Generic";
  title: string;
  form?: string; // official form code
  companyRole: string;
  clientRole: string;
  /** client requisites shown in the form, in order */
  clientFields: ClientField[];
  /** client requisites without which the document cannot be generated */
  clientRequired: ClientField[];
  /** client requisites that are only warned about when empty */
  clientWarn: ClientField[];
  /** company requisites shown (read-only) and warned about when empty */
  companyFields: CompanyField[];
  companyWarn: CompanyField[];
  /** blocks of document fields (stored in data.fields) */
  blocks: BlockDef[];
  itemColumns: ItemColumn[];
  itemsRequired: boolean;
  vat: VatPolicy;
  /** document-level work-date mode (АВР) */
  workDateMode?: boolean;
  /** variables specific to this type (on top of the common ones) */
  variables: VarDef[];
  /** item variables (keys without "item.") */
  itemVariables: string[];
  /** template-editor checklist: variables a template of this type is expected to use */
  expectedVariables: string[];
};

// ---------- common pieces ----------
const contractField: FieldDef = { key: "contract", label: "Договор (контракт)", fallback: "Без договора", maxLength: 500 };
const basisField: FieldDef = { key: "basis", label: "Основание", hint: "Например: Счёт на оплату №105 от 02.12.2026", wide: true, maxLength: 500 };
const notesField: FieldDef = { key: "notes", label: "Примечание", wide: true, kind: "textarea", maxLength: 5000 };

const VAT_MODE: FieldDef = {
  key: "vat_mode",
  label: "Цены в позициях",
  kind: "select",
  options: [
    { value: "included", label: "С НДС (НДС в том числе)" },
    { value: "on_top", label: "Без НДС (НДС начисляется сверху)" },
  ],
  initial: "included",
  hint: "Ставка НДС задаётся в каждой позиции; по умолчанию — из карточки компании (не плательщик НДС — «Без НДС»)",
};

const COMMON_ITEM_VARS = ["index", "name", "code", "unit", "quantity", "unit_price", "amount"];

export const COMMON_VARIABLES: VarDef[] = [
  { key: "document_number", label: "Номер документа", group: "Документ" },
  { key: "document_date", label: "Дата документа (ДД.ММ.ГГГГ)", group: "Документ" },
  { key: "document_date_long", label: "Дата прописью («10» декабря 2026 г.)", group: "Документ" },
  { key: "document_title", label: "Название документа", group: "Документ" },
  { key: "contract", label: "Договор (номер/«Без договора»)", group: "Документ" },
  { key: "basis", label: "Основание", group: "Документ" },
  { key: "notes", label: "Примечание", group: "Документ" },
  { key: "company_name", label: "Полное наименование", group: "Компания" },
  { key: "company_short_name", label: "Краткое наименование", group: "Компания" },
  { key: "company_bin", label: "ИИН/БИН", group: "Компания" },
  { key: "company_address", label: "Юр. адрес", group: "Компания" },
  { key: "company_actual_address", label: "Факт. адрес", group: "Компания" },
  { key: "company_phone", label: "Телефон", group: "Компания" },
  { key: "company_email", label: "Email", group: "Компания" },
  { key: "company_bank", label: "Банк", group: "Компания" },
  { key: "company_bik", label: "БИК", group: "Компания" },
  { key: "company_iik", label: "ИИК", group: "Компания" },
  { key: "company_kbe", label: "Кбе", group: "Компания" },
  { key: "company_knp", label: "КНП", group: "Компания" },
  { key: "company_nickname", label: "Никнейм", group: "Компания" },
  { key: "company_line", label: "Строка «БИН, наименование, адрес»", group: "Компания" },
  { key: "director_name", label: "Руководитель", group: "Компания" },
  { key: "director_position", label: "Должность руководителя", group: "Компания" },
  { key: "signer_name", label: "Подписант", group: "Компания" },
  { key: "signer_short", label: "Подписант кратко (Фамилия И. О.)", group: "Компания" },
  { key: "signer_basis", label: "Основание полномочий", group: "Компания" },
  { key: "client_name", label: "Наименование", group: "Контрагент" },
  { key: "client_bin", label: "ИИН/БИН", group: "Контрагент" },
  { key: "client_address", label: "Адрес", group: "Контрагент" },
  { key: "client_phone", label: "Телефон", group: "Контрагент" },
  { key: "client_email", label: "Email", group: "Контрагент" },
  { key: "client_bank", label: "Банк", group: "Контрагент" },
  { key: "client_bik", label: "БИК", group: "Контрагент" },
  { key: "client_iik", label: "ИИК", group: "Контрагент" },
  { key: "client_kbe", label: "Кбе", group: "Контрагент" },
  { key: "client_director", label: "Руководитель", group: "Контрагент" },
  { key: "client_director_position", label: "Должность руководителя", group: "Контрагент" },
  { key: "client_line", label: "Строка «БИН, наименование, адрес»", group: "Контрагент" },
  { key: "service_name", label: "Первая позиция: наименование", group: "Позиции" },
  { key: "quantity", label: "Первая позиция: количество", group: "Позиции" },
  { key: "unit", label: "Первая позиция: ед. изм.", group: "Позиции" },
  { key: "unit_price", label: "Первая позиция: цена", group: "Позиции" },
  { key: "items_count", label: "Количество позиций", group: "Итоги" },
  { key: "total_quantity", label: "Итого количество", group: "Итоги" },
  { key: "total_quantity_words", label: "Итого количество прописью", group: "Итоги" },
  { key: "total_quantity_words_cap", label: "Итого количество прописью (с заглавной)", group: "Итоги" },
  { key: "total_amount", label: "Итоговая сумма (с НДС)", group: "Итоги" },
  { key: "vat_amount", label: "Сумма НДС", group: "Итоги" },
  { key: "total_without_vat", label: "Сумма без НДС", group: "Итоги" },
  { key: "amount_words", label: "Сумма прописью (… тенге 00 тиын)", group: "Итоги" },
  { key: "amount_words_cap", label: "Сумма прописью с заглавной", group: "Итоги" },
  { key: "amount_int_words", label: "Сумма прописью без тенге", group: "Итоги" },
];

export const ITEM_VARIABLE_LABELS: Record<string, string> = {
  index: "№ п/п",
  code: "Код / номенклатурный номер",
  name: "Наименование",
  work_date: "Дата выполнения работ",
  report_info: "Сведения об отчёте",
  unit: "Ед. изм.",
  qty_requested: "Количество подлежит отпуску",
  quantity: "Количество (отпущено)",
  unit_price: "Цена",
  amount: "Сумма (кол-во × цена)",
  amount_net: "Стоимость без НДС",
  vat_rate: "Ставка НДС",
  vat: "Сумма НДС",
  amount_gross: "Стоимость с НДС",
  excise_rate: "Ставка акциза",
  excise: "Сумма акциза",
};

// ---------- Invoice (счёт на оплату) ----------
const invoice: DocSchema = {
  id: "invoice",
  module: "Invoice",
  title: "Счёт на оплату",
  companyRole: "Поставщик",
  clientRole: "Покупатель",
  clientFields: ["name", "bin", "address"],
  clientRequired: ["name"],
  clientWarn: ["bin"],
  companyFields: ["full_name", "bin", "legal_address", "iik", "bank_name", "bik", "kbe", "knp", "signer_name"],
  companyWarn: ["bin", "iik", "bank_name", "bik"],
  blocks: [{ id: "main", title: "Договор и примечание", fields: [contractField, basisField, notesField] }],
  itemColumns: [
    { key: "code", label: "Код", kind: "text", width: "80px", placeholder: "код" },
    { key: "name", label: "Наименование", kind: "textarea", width: "minmax(180px,1fr)", required: true, placeholder: "Наименование товара/работ/услуг" },
    { key: "quantity", label: "Кол-во", kind: "qty", width: "80px", required: true },
    { key: "unit", label: "Ед.", kind: "text", width: "70px" },
    { key: "unit_price", label: "Цена, ₸", kind: "money", width: "110px", required: true },
    { key: "amount", label: "Сумма", kind: "computed", width: "110px" },
  ],
  itemsRequired: true,
  vat: "company",
  variables: [],
  itemVariables: COMMON_ITEM_VARS,
  expectedVariables: ["document_number", "document_date", "company_name", "company_bin", "company_iik", "company_bank", "company_bik", "client_name", "client_bin", "item.name", "item.quantity", "item.unit_price", "item.amount", "total_amount", "amount_words"],
};

// ---------- Act (АВР, форма Р-1) ----------
const act: DocSchema = {
  id: "avr",
  module: "Act",
  title: "Акт выполненных работ (оказанных услуг)",
  form: "Р-1",
  companyRole: "Исполнитель",
  clientRole: "Заказчик",
  clientFields: ["name", "bin", "address", "director_name", "director_position"],
  clientRequired: ["name"],
  clientWarn: ["bin", "address", "director_name"],
  companyFields: ["full_name", "bin", "legal_address", "director_name", "director_position", "signer_name"],
  companyWarn: ["bin", "legal_address", "signer_name"],
  workDateMode: true,
  blocks: [
    { id: "main", title: "Основная информация", fields: [contractField] },
    {
      id: "extra",
      title: "Дополнительная информация",
      fields: [
        { key: "stock_info", label: "Сведения об использовании запасов заказчика", fallback: "Запасы заказчика не использовались", wide: true, maxLength: 1000 },
        { key: "attachments", label: "Приложения (перечень документации)", wide: true, maxLength: 1000, hint: "Пусто — строка остаётся незаполненной" },
        { key: "attachment_pages", label: "Количество страниц приложений", maxLength: 20 },
        basisField,
        notesField,
      ],
    },
    {
      id: "signatures",
      title: "Подписи",
      fields: [
        { key: "executor_position", label: "Должность исполнителя", fallbackFrom: "company.director_position", maxLength: 200 },
        { key: "executor_name", label: "ФИО подписанта исполнителя", fallbackFrom: "company.signer_short", maxLength: 200 },
        { key: "client_signer_position", label: "Должность подписанта заказчика", fallbackFrom: "client.director_position", maxLength: 200 },
        { key: "client_signer_name", label: "ФИО директора заказчика", fallbackFrom: "client.director_name", maxLength: 200 },
        { key: "sign_date", label: "Дата подписания (принятия)", kind: "date", hint: "Пусто — дата не печатается" },
      ],
      note: "Поля подписей и печатей (М.П.) остаются в форме Р-1 как в шаблоне.",
    },
  ],
  itemColumns: [
    { key: "name", label: "Наименование работ (услуг)", kind: "textarea", width: "minmax(180px,1fr)", required: true, placeholder: "Наименование работ/услуг" },
    { key: "work_date", label: "Дата выполнения", kind: "date", width: "140px" },
    { key: "report_info", label: "Сведения об отчёте", kind: "text", width: "130px", placeholder: "—" },
    { key: "unit", label: "Ед.", kind: "text", width: "70px" },
    { key: "quantity", label: "Кол-во", kind: "qty", width: "80px", required: true },
    { key: "unit_price", label: "Цена, ₸", kind: "money", width: "110px", required: true },
    { key: "amount", label: "Стоимость", kind: "computed", width: "110px" },
  ],
  itemsRequired: true,
  vat: "company",
  variables: [
    { key: "work_date", label: "Дата выполнения работ (общая)", group: "Документ" },
    { key: "stock_info", label: "Сведения о запасах заказчика", group: "Документ" },
    { key: "attachments", label: "Приложения", group: "Документ" },
    { key: "attachment_pages", label: "Кол-во страниц приложений", group: "Документ" },
    { key: "sign_date", label: "Дата подписания", group: "Документ" },
    { key: "executor_position", label: "Должность исполнителя", group: "Подписи" },
    { key: "executor_name", label: "ФИО исполнителя", group: "Подписи" },
    { key: "client_signer_position", label: "Должность подписанта заказчика", group: "Подписи" },
    { key: "client_signer_name", label: "ФИО подписанта заказчика", group: "Подписи" },
  ],
  itemVariables: ["index", "name", "work_date", "report_info", "unit", "quantity", "unit_price", "amount"],
  expectedVariables: ["document_number", "document_date", "contract", "company_name", "company_bin", "client_name", "client_bin", "item.name", "item.work_date", "item.quantity", "item.unit_price", "item.amount", "executor_name", "client_signer_name"],
};

// ---------- DeliveryNote (накладная, форма З-2) ----------
const deliveryNote: DocSchema = {
  id: "waybill",
  module: "DeliveryNote",
  title: "Накладная на отпуск запасов на сторону",
  form: "З-2",
  companyRole: "Отправитель",
  clientRole: "Получатель",
  clientFields: ["name", "bin", "address", "director_name"],
  clientRequired: ["name"],
  clientWarn: ["bin"],
  companyFields: ["full_name", "bin", "legal_address", "director_name", "director_position", "signer_name"],
  companyWarn: ["bin", "signer_name"],
  blocks: [
    {
      id: "delivery",
      title: "Дополнительные сведения",
      fields: [
        { key: "responsible_person", label: "Ответственный за поставку (ФИО)", maxLength: 200 },
        { key: "transport_org", label: "Транспортная организация", maxLength: 300 },
        { key: "ttn_number", label: "ТТН: номер", maxLength: 50 },
        { key: "ttn_date", label: "ТТН: дата", kind: "date" },
        VAT_MODE,
        basisField,
        notesField,
      ],
    },
    {
      id: "signatures",
      title: "Ответственные лица",
      fields: [
        { key: "release_allowed_position", label: "Отпуск разрешил: должность", fallbackFrom: "company.director_position", maxLength: 200 },
        { key: "release_allowed_name", label: "Отпуск разрешил: ФИО", fallbackFrom: "company.signer_short", maxLength: 200 },
        { key: "accountant_name", label: "Главный бухгалтер", fallback: "не предусмотрен", maxLength: 200 },
        { key: "released_by_name", label: "Отпустил: ФИО", fallbackFrom: "company.signer_short", maxLength: 200 },
        { key: "received_by_name", label: "Запасы получил: ФИО", fallbackFrom: "client.director_name", maxLength: 200 },
        { key: "poa_number", label: "Доверенность: номер", maxLength: 50, hint: "Если товар получает представитель по доверенности" },
        { key: "poa_date", label: "Доверенность: дата", kind: "date" },
        { key: "poa_issued_by", label: "Доверенность выдана (кем)", maxLength: 300, wide: true },
      ],
      note: "Подписи и печать (М.П.) остаются в форме З-2 как в шаблоне.",
    },
  ],
  itemColumns: [
    { key: "name", label: "Наименование, характеристика", kind: "textarea", width: "minmax(170px,1fr)", required: true, placeholder: "Наименование товара" },
    { key: "code", label: "Номенкл. номер", kind: "text", width: "90px" },
    { key: "unit", label: "Ед.", kind: "text", width: "64px" },
    { key: "qty_requested", label: "Подлежит отпуску", kind: "qty", width: "86px", required: true },
    { key: "quantity", label: "Отпущено", kind: "qty", width: "86px", required: true },
    { key: "unit_price", label: "Цена, ₸", kind: "money", width: "104px", required: true },
    { key: "vat_rate", label: "НДС", kind: "vat_rate", width: "96px" },
    { key: "amount_gross", label: "Сумма с НДС", kind: "computed", width: "104px" },
  ],
  itemsRequired: true,
  vat: "per_item",
  variables: [
    { key: "responsible_person", label: "Ответственный за поставку", group: "Документ" },
    { key: "transport_org", label: "Транспортная организация", group: "Документ" },
    { key: "ttn", label: "ТТН (номер и дата)", group: "Документ" },
    { key: "ttn_number", label: "ТТН: номер", group: "Документ" },
    { key: "ttn_date", label: "ТТН: дата", group: "Документ" },
    { key: "total_qty_requested", label: "Итого подлежит отпуску", group: "Итоги" },
    { key: "release_allowed_position", label: "Отпуск разрешил: должность", group: "Подписи" },
    { key: "release_allowed_name", label: "Отпуск разрешил: ФИО", group: "Подписи" },
    { key: "accountant_name", label: "Главный бухгалтер", group: "Подписи" },
    { key: "released_by_name", label: "Отпустил", group: "Подписи" },
    { key: "received_by_name", label: "Запасы получил", group: "Подписи" },
    { key: "poa", label: "Доверенность (№ и дата)", group: "Подписи" },
    { key: "poa_issued_by", label: "Доверенность выдана", group: "Подписи" },
  ],
  itemVariables: ["index", "name", "code", "unit", "qty_requested", "quantity", "unit_price", "amount", "amount_net", "vat_rate", "vat", "amount_gross"],
  expectedVariables: ["document_number", "document_date", "company_name", "company_bin", "client_name", "item.name", "item.code", "item.qty_requested", "item.quantity", "item.unit_price", "item.amount_gross", "item.vat", "total_quantity", "total_quantity_words", "total_amount", "amount_words_cap", "release_allowed_name", "released_by_name", "received_by_name"],
};

// ---------- TaxInvoice (счёт-фактура) ----------
const taxInvoice: DocSchema = {
  id: "esf",
  module: "TaxInvoice",
  title: "Счёт-фактура",
  companyRole: "Поставщик",
  clientRole: "Покупатель",
  clientFields: ["name", "bin", "address", "iik", "bank_name", "bik"],
  clientRequired: ["name", "bin"],
  clientWarn: ["address", "iik", "bank_name", "bik"],
  companyFields: ["full_name", "bin", "legal_address", "iik", "bank_name", "bik", "director_name", "director_position", "signer_name"],
  companyWarn: ["bin", "legal_address", "iik", "bank_name", "bik"],
  blocks: [
    {
      id: "main",
      title: "Основная информация",
      fields: [
        { key: "turnover_date", label: "Дата совершения оборота", kind: "date", required: true, hint: "Отдельно от даты выписки; не подставляется автоматически" },
        contractField,
        VAT_MODE,
      ],
    },
    {
      id: "delivery",
      title: "Информация о поставке",
      fields: [
        { key: "destination", label: "Пункт назначения", fallbackFrom: "client.address", wide: true, maxLength: 500 },
        { key: "payment_terms", label: "Условия оплаты по договору", initial: "Безналичный расчет", fallback: "Безналичный расчет", maxLength: 500 },
        { key: "dispatch_method", label: "Способ отправления", initial: "Самовывоз", fallback: "Самовывоз", maxLength: 200 },
        { key: "poa", label: "Поставка по доверенности", fallback: "Без доверенности", maxLength: 300 },
        { key: "ttn", label: "Товарно-транспортная накладная", maxLength: 200 },
        { key: "consignor", label: "Грузоотправитель (БИН, наименование, адрес)", fallbackFrom: "company.line", wide: true, maxLength: 500 },
        { key: "consignee", label: "Грузополучатель (БИН, наименование, адрес)", fallbackFrom: "client.line", wide: true, maxLength: 500 },
        { key: "recipient", label: "Получатель", fallbackFrom: "client.name", wide: true, maxLength: 500 },
      ],
      note: "Грузоотправитель и грузополучатель по умолчанию берутся из карточек компании и покупателя.",
    },
    {
      id: "signatures",
      title: "Ответственные лица",
      fields: [
        { key: "head_name", label: "Руководитель (ФИО)", fallbackFrom: "company.signer_short", maxLength: 200 },
        { key: "accountant_name", label: "Главный бухгалтер", fallback: "Не предусмотрен", maxLength: 200 },
        { key: "responsible_position", label: "Ответственное лицо поставщика: должность", fallbackFrom: "company.director_position", maxLength: 200 },
        { key: "responsible_name", label: "Ответственное лицо поставщика: ФИО", fallbackFrom: "company.signer_short", maxLength: 200 },
        notesField,
      ],
    },
  ],
  itemColumns: [
    { key: "name", label: "Наименование", kind: "textarea", width: "minmax(170px,1fr)", required: true, placeholder: "Наименование товаров/работ/услуг" },
    { key: "unit", label: "Ед.", kind: "text", width: "64px" },
    { key: "quantity", label: "Кол-во", kind: "qty", width: "78px", required: true },
    { key: "unit_price", label: "Цена, ₸", kind: "money", width: "104px", required: true },
    { key: "vat_rate", label: "Ставка НДС", kind: "vat_rate", width: "96px" },
    { key: "excise_rate", label: "Акциз: ставка", kind: "text", width: "78px", placeholder: "—" },
    { key: "excise_amount", label: "Акциз: сумма", kind: "money", width: "96px", placeholder: "—" },
    { key: "amount_gross", label: "Всего", kind: "computed", width: "104px" },
  ],
  itemsRequired: true,
  vat: "per_item",
  variables: [
    { key: "turnover_date", label: "Дата совершения оборота", group: "Документ" },
    { key: "destination", label: "Пункт назначения", group: "Поставка" },
    { key: "payment_terms", label: "Условия оплаты", group: "Поставка" },
    { key: "dispatch_method", label: "Способ отправления", group: "Поставка" },
    { key: "poa", label: "Доверенность", group: "Поставка" },
    { key: "ttn", label: "ТТН", group: "Поставка" },
    { key: "consignor", label: "Грузоотправитель", group: "Поставка" },
    { key: "consignee", label: "Грузополучатель", group: "Поставка" },
    { key: "recipient", label: "Получатель", group: "Поставка" },
    { key: "total_excise", label: "Итого акциз", group: "Итоги" },
    { key: "head_name", label: "Руководитель", group: "Подписи" },
    { key: "accountant_name", label: "Главный бухгалтер", group: "Подписи" },
    { key: "responsible_position", label: "Ответственное лицо: должность", group: "Подписи" },
    { key: "responsible_name", label: "Ответственное лицо: ФИО", group: "Подписи" },
  ],
  itemVariables: ["index", "name", "unit", "quantity", "unit_price", "amount_net", "vat_rate", "vat", "amount_gross", "excise_rate", "excise"],
  expectedVariables: ["document_number", "document_date", "turnover_date", "company_name", "company_bin", "company_iik", "company_bank", "company_bik", "client_name", "client_bin", "item.name", "item.quantity", "item.amount_net", "item.vat_rate", "item.vat", "item.amount_gross", "total_without_vat", "vat_amount", "total_amount", "head_name"],
};

// ---------- other types (contract, offer, other): the previous generic form ----------
function generic(id: string, title: string, blocks: BlockDef[], itemsRequired: boolean): DocSchema {
  return {
    ...invoice,
    id,
    module: "Generic",
    title,
    companyRole: "Исполнитель",
    clientRole: "Заказчик",
    blocks,
    itemsRequired,
    expectedVariables: ["document_number", "document_date", "client_name"],
  };
}

const contract = generic(
  "contract",
  "Договор",
  [
    {
      id: "main",
      title: "Условия договора",
      fields: [
        contractField,
        { key: "contract_subject", label: "Предмет договора", kind: "textarea", wide: true, maxLength: 5000 },
        { key: "payment_terms", label: "Порядок оплаты", kind: "textarea", maxLength: 5000 },
        { key: "deadline", label: "Сроки", kind: "textarea", maxLength: 2000 },
        { key: "liability", label: "Ответственность", kind: "textarea", wide: true, maxLength: 5000, hint: "Подставляется в шаблон, только если в нём есть {{liability}}. Юридический текст шаблона не изменяется." },
        basisField,
        notesField,
      ],
    },
  ],
  false,
);
contract.variables = [
  { key: "contract_subject", label: "Предмет договора", group: "Договор" },
  { key: "payment_terms", label: "Порядок оплаты", group: "Договор" },
  { key: "deadline", label: "Сроки", group: "Договор" },
  { key: "liability", label: "Ответственность", group: "Договор" },
];
const offer = generic("offer", "Коммерческое предложение", [{ id: "main", title: "Дополнительно", fields: [contractField, basisField, notesField] }], true);
const other = generic("other", "Документ", [{ id: "main", title: "Дополнительно", fields: [contractField, basisField, notesField] }], false);

export const DOC_SCHEMAS: Record<string, DocSchema> = { invoice, avr: act, waybill: deliveryNote, esf: taxInvoice, contract, offer, other };
/** The four document types with their own forms and template settings. */
export const MAIN_DOC_TYPES = ["invoice", "avr", "waybill", "esf"] as const;

export function schemaFor(docType: string): DocSchema {
  return DOC_SCHEMAS[docType] || other;
}

/** All document-field keys of a type (data.fields). */
export function fieldKeys(s: DocSchema): string[] {
  return s.blocks.flatMap((b) => b.fields.map((f) => f.key));
}

/** Variables available in templates of a type: common + type-specific. */
export function variablesFor(docType: string): VarDef[] {
  const s = schemaFor(docType);
  const seen = new Set<string>();
  const out: VarDef[] = [];
  for (const v of [...COMMON_VARIABLES, ...s.variables]) {
    if (seen.has(v.key)) continue;
    seen.add(v.key);
    out.push(v);
  }
  return out;
}

export function itemVariablesFor(docType: string): { key: string; label: string }[] {
  return schemaFor(docType).itemVariables.map((k) => ({ key: `item.${k}`, label: ITEM_VARIABLE_LABELS[k] || k }));
}

/** Every variable name the engine knows (any type) — anything else in a template is a typo. */
export function allKnownVariables(): Set<string> {
  const s = new Set<string>();
  for (const v of COMMON_VARIABLES) s.add(v.key);
  for (const sc of Object.values(DOC_SCHEMAS)) {
    for (const v of sc.variables) s.add(v.key);
    for (const k of sc.itemVariables) s.add(`item.${k}`);
  }
  for (const k of Object.keys(ITEM_VARIABLE_LABELS)) s.add(`item.${k}`);
  for (const k of ["document_year", "document_type", "company_legal_form", "work_date", "vat_rate_label", "total_amount_net", "total_vat_rate"]) s.add(k);
  return s;
}

// ---------- VAT ----------
/** Effective VAT rate of an item: "none" (Без НДС) or a percent string. */
export function effectiveVatRate(itemRate: string | undefined, company: { vat_payer?: boolean; vat_rate?: string | number }): string {
  const r = (itemRate ?? "").trim();
  if (r === "none") return "none";
  if (r !== "" && /^\d+(\.\d+)?$/.test(r)) return String(Number(r));
  return company.vat_payer && Number(company.vat_rate) > 0 ? String(Number(company.vat_rate)) : "none";
}
export const VAT_RATE_OPTIONS = [
  { value: "", label: "Как у компании" },
  { value: "none", label: "Без НДС" },
  { value: "0", label: "0%" },
  { value: "12", label: "12%" },
  { value: "16", label: "16%" },
];
export function vatRateLabel(rate: string): string {
  return rate === "none" ? "Без НДС" : `${rate.replace(".", ",")}%`;
}

// ---------- checks shared by the form and the server ----------
export type CheckInput = {
  doc_type: string;
  date: string;
  client: Partial<Record<ClientField, string>>;
  company?: Partial<Record<CompanyField, string>> | null;
  items: Record<string, string | undefined>[];
  fields: Record<string, string | undefined>;
};
export type CheckResult = { errors: string[]; warnings: string[] };

const num = (v: string | undefined) => Number(String(v ?? "").replace(/\s/g, "").replace(",", "."));
const isIso = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export function checkDocument(input: CheckInput, opts: { forGenerate: boolean }): CheckResult {
  const s = schemaFor(input.doc_type);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isIso(input.date)) errors.push("Укажите корректную дату документа");
  // client
  for (const k of s.clientRequired) {
    if (!(input.client[k] || "").trim()) (opts.forGenerate ? errors : warnings).push(`${s.clientRole}: укажите «${CLIENT_FIELD_LABELS[k]}»`);
  }
  const bin = (input.client.bin || "").trim();
  if (bin && !/^\d{12}$/.test(bin)) errors.push(`${s.clientRole}: ИИН/БИН — 12 цифр`);
  for (const k of s.clientWarn) {
    if (!(input.client[k] || "").trim()) warnings.push(`${s.clientRole}: не заполнено «${CLIENT_FIELD_LABELS[k]}» — в документе будет пусто`);
  }
  // company
  if (input.company) {
    for (const k of s.companyWarn) {
      const v = k === "signer_name" ? input.company.signer_name || input.company.director_name : input.company[k];
      if (!String(v ?? "").trim()) warnings.push(`${s.companyRole} (ваша компания): не заполнено «${COMPANY_FIELD_LABELS[k]}» — дополните карточку компании`);
    }
  }
  // fields
  for (const b of s.blocks) {
    for (const f of b.fields) {
      const v = (input.fields[f.key] || "").trim();
      if (f.required && !v) (opts.forGenerate ? errors : warnings).push(`Укажите «${f.label}»`);
      if (f.kind === "date" && v && !isIso(v)) errors.push(`«${f.label}»: некорректная дата`);
    }
  }
  if (s.workDateMode && input.fields.work_date_mode === "manual" && !isIso(input.fields.work_date)) errors.push("Укажите дату выполнения работ или выберите прочерк «-»");
  // items
  const items = input.items.filter((it) => (it.name || "").trim() || (it.unit_price || "").trim());
  if (s.itemsRequired && !items.length) (opts.forGenerate ? errors : warnings).push("Добавьте хотя бы одну позицию");
  const cols = new Set(s.itemColumns.map((c) => c.key));
  items.forEach((it, i) => {
    const n = `Позиция ${i + 1}`;
    if (!(it.name || "").trim()) errors.push(`${n}: наименование`);
    const q = num(it.quantity);
    if (!(q > 0)) errors.push(`${n}: ${cols.has("qty_requested") ? "количество «отпущено»" : "количество"} должно быть больше 0`);
    if (cols.has("qty_requested")) {
      const r = (it.qty_requested || "").trim();
      if (!r) (opts.forGenerate ? errors : warnings).push(`${n}: укажите количество «подлежит отпуску»`);
      else if (!(num(r) >= 0)) errors.push(`${n}: количество «подлежит отпуску» — число`);
      else if (num(r) < q) warnings.push(`${n}: отпущено больше, чем подлежит отпуску`);
    }
    const p = (it.unit_price || "").trim();
    if (!p || !(num(p) >= 0)) errors.push(`${n}: цена`);
    if (cols.has("work_date") && it.work_date && !isIso(it.work_date)) errors.push(`${n}: некорректная дата выполнения`);
    if (cols.has("work_date") && it.work_date && isIso(input.date) && it.work_date > input.date) warnings.push(`${n}: дата выполнения позже даты акта`);
    if (cols.has("excise_amount") && (it.excise_amount || "").trim() && !(num(it.excise_amount) >= 0)) errors.push(`${n}: сумма акциза — число`);
    if ((it.name || "").length > 600) warnings.push(`${n}: очень длинное наименование — строка таблицы станет высокой`);
  });
  if (input.doc_type === "esf" && isIso(input.fields.turnover_date) && isIso(input.date) && input.fields.turnover_date! > input.date) {
    warnings.push("Дата совершения оборота позже даты выписки счёта-фактуры");
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}
