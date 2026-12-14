"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { Button, Card, Field, Input, Modal, Select, confirmAction, cx, useToast } from "./ui";
import { RequisitesImport, type ImportResult } from "./RequisitesImport";

type Account = { bank_name: string; bik: string; iik: string; note: string };

export type CompanyData = Record<string, unknown> & { id?: string };

const EMPTY: CompanyData = {
  full_name: "",
  short_name: "",
  nickname: "",
  legal_form: "ИП",
  bin: "",
  legal_address: "",
  actual_address: "",
  phone: "",
  email: "",
  bank_name: "",
  bik: "",
  iik: "",
  kbe: "19",
  knp: "859",
  director_name: "",
  director_position: "Индивидуальный предприниматель",
  signer_name: "",
  signer_basis: "",
  vat_payer: false,
  vat_rate: 0,
  brand_color: "#2563eb",
  drive_layout: "deal_folder",
  deal_folder_pattern: "№{number} — {client}",
  file_name_pattern: "{type} №{number} от {date} - {client}",
  allow_create_folders: false,
  type_folders: {},
  archived: false,
  bank_accounts: [],
};
const FORMS = ["ИП", "ТОО", "АО", "ФЛ", "Другое"];

export function CompanyForm({ initial, onSaved }: { initial?: CompanyData; onSaved: (c: CompanyData) => void }) {
  const toast = useToast();
  const [c, setC] = useState<CompanyData>({ ...EMPTY, ...(initial || {}) });
  const [base, setBase] = useState<CompanyData>({ ...EMPTY, ...(initial || {}) });
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [imported, setImported] = useState<Set<string>>(new Set());
  const [conflict, setConflict] = useState<{ id: string; name: string } | null>(null);
  const v = (k: string) => String(c[k] ?? "");
  const set = (k: string, val: unknown) => setC((x) => ({ ...x, [k]: val }));
  const accounts = (c.bank_accounts as Account[]) || [];
  const setAccounts = (a: Account[]) => set("bank_accounts", a);
  const dirty = JSON.stringify(c) !== JSON.stringify(base);
  const inp = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string, cls?: string) => (
    <Field label={label} hint={imported.has(k) && base[k] ? `было: ${String(base[k])}` : hint} className={cls}>
      <Input className={cx(imported.has(k) && "ring-2 ring-amber-300")} value={v(k)} onChange={(e) => set(k, e.target.value)} {...props} />
    </Field>
  );

  /** Recognised requisites go into the form; saving is still the user's explicit action. */
  async function applyImport(r: ImportResult) {
    setImportOpen(false);
    const x = r.values;
    if (x.bin) {
      const found = await apiFetch<{ id: string; name: string }[]>(`/api/requisites/match?kind=company&bin=${x.bin}`).catch(() => []);
      const other = found.find((f) => f.id !== c.id);
      if (other) {
        setConflict(other);
        return;
      }
      if (c.id && base.bin && base.bin !== x.bin && !confirmAction(`ИИН/БИН в реквизитах (${x.bin}) отличается от текущего (${String(base.bin)}). Это точно реквизиты этой компании?`)) return;
    }
    const map: Record<string, string> = {
      full_name: x.name, short_name: c.short_name ? "" : x.name, legal_form: FORMS.includes(x.legal_form) ? x.legal_form : "", bin: x.bin,
      legal_address: x.legal_address, actual_address: x.actual_address, phone: x.phone, email: x.email, kbe: x.kbe, knp: x.knp,
      director_name: x.director_name, director_position: x.director_position,
    };
    const next: CompanyData = { ...c };
    const changed = new Set<string>();
    for (const [k, val] of Object.entries(map)) if (val && val !== String(c[k] ?? "")) { next[k] = val; changed.add(k); }
    // bank accounts: the first recognised one becomes the main account only if there is none; others are added
    const recognised = r.bank_accounts.length ? r.bank_accounts : x.iik ? [{ iik: x.iik, bik: x.bik, bank_name: x.bank_name }] : [];
    const extra = [...accounts];
    for (const a of recognised) {
      if (!a.iik || a.iik === next.iik || extra.some((e) => e.iik === a.iik)) continue;
      if (!next.iik) {
        Object.assign(next, { iik: a.iik, bik: a.bik || x.bik, bank_name: a.bank_name || x.bank_name });
        ["iik", "bik", "bank_name"].forEach((k) => changed.add(k));
      } else extra.push({ iik: a.iik, bik: a.bik, bank_name: a.bank_name, note: "из импорта" });
    }
    if (extra.length !== accounts.length) changed.add("bank_accounts");
    next.bank_accounts = extra;
    setC(next);
    setImported(changed);
  }

  async function save() {
    setSaving(true);
    try {
      const payload = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, c[k] ?? EMPTY[k]]));
      payload.vat_rate = Number(payload.vat_rate || 0);
      const r = c.id
        ? await apiFetch<CompanyData>(`/api/companies/${c.id}`, { method: "PUT", json: payload })
        : await apiFetch<CompanyData>("/api/companies", { method: "POST", json: payload });
      toast.ok(c.id ? "Изменения сохранены. Уже выписанные документы не меняются — новые реквизиты будут в новых документах." : "Компания добавлена");
      setBase({ ...EMPTY, ...r });
      setC({ ...EMPTY, ...r });
      setImported(new Set());
      onSaved(r);
    } catch (e) {
      toast.err(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
        <span className="text-muted">{imported.size ? `Из импорта подставлено полей: ${imported.size} (подсвечены). Проверьте и нажмите «Сохранить».` : "Реквизиты можно заполнить из текста, файла или фото."}</span>
        <Button size="sm" onClick={() => setImportOpen(true)}>
          Импортировать реквизиты компании
        </Button>
      </div>
      <Card title="Основное">
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          {inp("full_name", "Полное наименование", { placeholder: "Индивидуальный предприниматель «13 Sep»" }, undefined, "sm:col-span-2")}
          {inp("short_name", "Краткое наименование", { placeholder: "ИП 13 Sep" })}
          {inp("nickname", "Обозначение / никнейм", { placeholder: "@kzwaits" })}
          <Field label="Форма">
            <Select value={v("legal_form")} onChange={(e) => set("legal_form", e.target.value)}>
              {FORMS.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
          {inp("bin", "ИИН/БИН", { inputMode: "numeric", maxLength: 12 }, "12 цифр")}
          {inp("legal_address", "Юридический адрес", {}, undefined, "sm:col-span-2")}
          {inp("actual_address", "Фактический адрес", {}, "Если совпадает — оставьте пустым", "sm:col-span-2")}
          {inp("phone", "Телефон")}
          {inp("email", "Email", { type: "email" })}
        </div>
      </Card>
      <Card title="Банковские реквизиты">
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          <p className="text-xs text-muted sm:col-span-2">Основной счёт — подставляется в документы.</p>
          {inp("bank_name", "Банк", { placeholder: "АО «KASPI BANK»" }, undefined, "sm:col-span-2")}
          {inp("bik", "БИК", { placeholder: "CASPKZKA" })}
          {inp("iik", "ИИК", { placeholder: "KZ…" })}
          <div className={cx("space-y-2 sm:col-span-2", imported.has("bank_accounts") && "rounded bg-amber-50 p-2")}>
            <div className="text-sm font-medium">Дополнительные счета</div>
            {accounts.map((a, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1.3fr_0.8fr_1.4fr_1fr_auto]">
                <Input placeholder="Банк" value={a.bank_name} onChange={(e) => setAccounts(accounts.map((x, j) => (j === i ? { ...x, bank_name: e.target.value } : x)))} />
                <Input placeholder="БИК" value={a.bik} onChange={(e) => setAccounts(accounts.map((x, j) => (j === i ? { ...x, bik: e.target.value.toUpperCase() } : x)))} />
                <Input placeholder="ИИК KZ…" value={a.iik} onChange={(e) => setAccounts(accounts.map((x, j) => (j === i ? { ...x, iik: e.target.value.toUpperCase().replace(/\s/g, "") } : x)))} />
                <Input placeholder="Комментарий" value={a.note} onChange={(e) => setAccounts(accounts.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Сделать основным (для новых документов)"
                    onClick={() => {
                      const main = { bank_name: v("bank_name"), bik: v("bik"), iik: v("iik"), note: "" };
                      const rest = accounts.filter((_, j) => j !== i);
                      setC((x) => ({ ...x, bank_name: a.bank_name, bik: a.bik, iik: a.iik, bank_accounts: main.iik ? [main, ...rest] : rest }));
                    }}
                  >
                    Основной
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAccounts(accounts.filter((_, j) => j !== i))}>
                    ✕
                  </Button>
                </span>
              </div>
            ))}
            {accounts.length < 10 && (
              <Button size="sm" variant="ghost" onClick={() => setAccounts([...accounts, { bank_name: "", bik: "", iik: "", note: "" }])}>
                + Добавить счёт
              </Button>
            )}
          </div>
          {inp("kbe", "Кбе")}
          {inp("knp", "Код назначения платежа (КНП)")}
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={Boolean(c.vat_payer)} onChange={(e) => set("vat_payer", e.target.checked)} /> Плательщик НДС
          </label>
          {Boolean(c.vat_payer) && inp("vat_rate", "Ставка НДС, %", { type: "number", min: 0, max: 100 })}
        </div>
      </Card>
      <Card title="Руководитель и подпись">
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          {inp("director_name", "Руководитель (ФИО)")}
          {inp("director_position", "Должность")}
          {inp("signer_name", "Подписант", {}, "Если пусто — руководитель")}
          {inp("signer_basis", "Основание полномочий", { placeholder: "Устав / талон о регистрации ИП / доверенность №…" })}
        </div>
      </Card>
      <Card title="Google Drive: размещение файлов">
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          <Field label="Структура папок" className="sm:col-span-2">
            <Select value={v("drive_layout")} onChange={(e) => set("drive_layout", e.target.value)}>
              <option value="deal_folder">Папка компании → папка сделки «№110 — Клиент» → файлы (как сейчас в вашем Drive)</option>
              <option value="type_folders">Папка компании → папки по типам (Счета, АВР, КП…)</option>
              <option value="flat">Все файлы сразу в папке компании</option>
            </Select>
          </Field>
          {v("drive_layout") === "deal_folder" &&
            inp("deal_folder_pattern", "Имя папки сделки", {}, "Переменные: {number} {client} {date} {type} {company}")}
          {inp("file_name_pattern", "Имя файла", {}, "Пример: АВР №105 от 10.12.2026 - ТОО Клиент.pdf")}
          {v("drive_layout") === "deal_folder" && (
            <label className="flex items-start gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-0.5" checked={Boolean(c.allow_create_folders)} onChange={(e) => set("allow_create_folders", e.target.checked)} />
              <span>
                Разрешить создавать папку сделки, если её ещё нет
                <span className="block text-xs text-muted">Перед созданием сайт проверяет, что такой папки нет. Без галочки файлы попадут в папку компании.</span>
              </span>
            </label>
          )}
        </div>
      </Card>
      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-white/90 py-3 backdrop-blur">
        <Button
          variant="ghost"
          disabled={!dirty}
          onClick={() => {
            setC(base);
            setImported(new Set());
          }}
        >
          Отменить изменения
        </Button>
        <Button variant="primary" onClick={save} loading={saving} disabled={!dirty && Boolean(c.id)}>
          Сохранить
        </Button>
      </div>
      <RequisitesImport open={importOpen} onClose={() => setImportOpen(false)} onApply={applyImport} />
      <Modal open={Boolean(conflict)} onClose={() => setConflict(null)} title="Компания с этим ИИН/БИН уже есть">
        {conflict && (
          <div className="space-y-3 text-sm">
            <p>
              В системе уже есть компания <b>{conflict.name}</b> с таким ИИН/БИН. Новую компанию создавать не нужно — откройте её карточку и импортируйте реквизиты там, чтобы обновить.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConflict(null)}>
                Закрыть
              </Button>
              <Link className="inline-flex h-9 items-center rounded-md bg-accent px-3 text-sm text-white" href={`/companies/${conflict.id}`}>
                Открыть «{conflict.name}»
              </Link>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
