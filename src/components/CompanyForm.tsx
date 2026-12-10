"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { Button, Card, Field, Input, Select, useToast } from "./ui";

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
};

export function CompanyForm({ initial, onSaved }: { initial?: CompanyData; onSaved: (c: CompanyData) => void }) {
  const toast = useToast();
  const [c, setC] = useState<CompanyData>({ ...EMPTY, ...(initial || {}) });
  const [saving, setSaving] = useState(false);
  const v = (k: string) => String(c[k] ?? "");
  const set = (k: string, val: unknown) => setC((x) => ({ ...x, [k]: val }));
  const inp = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string, cls?: string) => (
    <Field label={label} hint={hint} className={cls}>
      <Input value={v(k)} onChange={(e) => set(k, e.target.value)} {...props} />
    </Field>
  );

  async function save() {
    setSaving(true);
    try {
      const payload = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, c[k] ?? EMPTY[k]]));
      payload.vat_rate = Number(payload.vat_rate || 0);
      const r = c.id
        ? await apiFetch<CompanyData>(`/api/companies/${c.id}`, { method: "PUT", json: payload })
        : await apiFetch<CompanyData>("/api/companies", { method: "POST", json: payload });
      toast.ok("Сохранено");
      onSaved(r);
    } catch (e) {
      toast.err(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card title="Основное">
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          {inp("full_name", "Полное наименование", { placeholder: "Индивидуальный предприниматель «13 Sep»" }, undefined, "sm:col-span-2")}
          {inp("short_name", "Краткое наименование", { placeholder: "ИП 13 Sep" })}
          {inp("nickname", "Обозначение / никнейм", { placeholder: "@kzwaits" })}
          <Field label="Форма">
            <Select value={v("legal_form")} onChange={(e) => set("legal_form", e.target.value)}>
              {["ИП", "ТОО", "АО", "ФЛ", "Другое"].map((x) => (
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
          {inp("bank_name", "Банк", { placeholder: "АО «KASPI BANK»" }, undefined, "sm:col-span-2")}
          {inp("bik", "БИК", { placeholder: "CASPKZKA" })}
          {inp("iik", "ИИК", { placeholder: "KZ…" })}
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
      <div className="flex justify-end">
        <Button variant="primary" onClick={save} loading={saving}>
          Сохранить
        </Button>
      </div>
    </div>
  );
}
