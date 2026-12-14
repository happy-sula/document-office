"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { Badge, Button, Field, Input, Modal, Tabs, Textarea, cx, useToast } from "./ui";

export type ParsedField = { value: string; candidates: string[]; warning?: string };
export type Parsed = {
  fields: Record<string, ParsedField>;
  bank_accounts: { bank_name: string; bik: string; iik: string }[];
  bin_kind: "iin" | "bin" | "unknown" | "";
  extra: string[];
  warnings: string[];
  source: string;
};
export type ImportResult = { values: Record<string, string>; extra: string[]; bank_accounts: Parsed["bank_accounts"] };

const LABELS: [string, string][] = [
  ["name", "Наименование"],
  ["legal_form", "Форма (ТОО, ИП…)"],
  ["bin", "ИИН/БИН"],
  ["legal_address", "Юридический адрес"],
  ["actual_address", "Фактический адрес"],
  ["director_name", "Руководитель (ФИО)"],
  ["director_position", "Должность руководителя"],
  ["bank_name", "Банк"],
  ["bik", "БИК"],
  ["iik", "ИИК"],
  ["kbe", "КБе"],
  ["knp", "КНП"],
  ["phone", "Телефон"],
  ["email", "Email"],
];
const ACCEPT = ".txt,.csv,.docx,.pdf,.xlsx,.xls,.jpg,.jpeg,.png,.webp,.heic";

/**
 * Two ways in (pasted text — e.g. a WhatsApp message — or a file), one way out: the user reviews and edits
 * every recognised value and presses "Подставить в форму". Nothing is saved by this component.
 */
export function RequisitesImport({ open, onClose, onApply, fields }: { open: boolean; onClose: () => void; onApply: (r: ImportResult) => void; fields?: string[] }) {
  const toast = useToast();
  const [tab, setTab] = useState("text");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Parsed | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [takeExtra, setTakeExtra] = useState(false);
  const shown = LABELS.filter(([k]) => !fields || fields.includes(k));

  function reset() {
    setRes(null);
    setVals({});
    setText("");
    setFile(null);
    setTakeExtra(false);
  }

  async function recognise() {
    setBusy(true);
    try {
      let r: Parsed;
      if (tab === "file") {
        if (!file) throw new Error("Выберите файл");
        if (file.size > 5 * 1024 * 1024) throw new Error("Файл больше 5 МБ");
        const fd = new FormData();
        fd.append("file", file);
        r = await apiFetch<Parsed>("/api/requisites/parse", { method: "POST", body: fd });
      } else {
        if (!text.trim()) throw new Error("Вставьте текст с реквизитами");
        r = await apiFetch<Parsed>("/api/requisites/parse", { method: "POST", json: { text } });
      }
      setRes(r);
      setVals(Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, v.value])));
      const found = Object.values(r.fields).filter((v) => v.value).length;
      if (!found) toast.info("Реквизиты не найдены. Проверьте текст или заполните поля вручную.");
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }

  const binHint =
    vals.bin && /^\d{12}$/.test(vals.bin)
      ? res?.bin_kind === "iin" && vals.bin === res.fields.bin?.value
        ? "Похоже на ИИН (физлицо / ИП)"
        : res?.bin_kind === "bin" && vals.bin === res.fields.bin?.value
          ? "Похоже на БИН (юрлицо)"
          : undefined
      : vals.bin
        ? "ИИН/БИН — 12 цифр"
        : undefined;

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title="Импортировать реквизиты"
      wide
    >
      {!res ? (
        <div className="space-y-3">
          <Tabs
            tabs={[
              { id: "text", label: "Вставить текст" },
              { id: "file", label: "Загрузить файл" },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === "text" ? (
            <Textarea
              className="min-h-[220px]"
              placeholder={"Вставьте реквизиты: из WhatsApp, письма, карточки компании…\n\nТОО «Пример»\nБИН 180740000006\nЮр. адрес: г. Алматы, …\nИИК KZ…  БИК …"}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          ) : (
            <div className="space-y-2 text-sm">
              <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} />
              <p className="text-xs text-muted">TXT, DOCX, PDF, XLSX, XLS, а также фото и сканы (JPG, PNG, скан PDF — распознаются через подключённый Google, бесплатно). До 5 МБ.</p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Отмена
            </Button>
            <Button variant="primary" loading={busy} onClick={recognise}>
              Распознать
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">Проверьте и при необходимости исправьте значения. Пустые поля не найдены в тексте — их можно заполнить вручную. Ничего не сохраняется, пока вы не нажмёте «Сохранить» в карточке.</p>
          {res.warnings.map((w) => (
            <p key={w} className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {w}
            </p>
          ))}
          <div className="grid gap-3 sm:grid-cols-2">
            {shown.map(([k, label]) => {
              const f = res.fields[k];
              const others = (f?.candidates || []).filter((c) => c !== vals[k]);
              return (
                <Field key={k} label={label} className={["name", "legal_address", "actual_address"].includes(k) ? "sm:col-span-2" : ""} hint={k === "bin" ? binHint : f?.warning}>
                  <Input
                    className={cx(vals[k] ? "" : "bg-surface")}
                    value={vals[k] || ""}
                    placeholder="не найдено"
                    onChange={(e) => setVals({ ...vals, [k]: k === "bin" ? e.target.value.replace(/\D/g, "").slice(0, 12) : e.target.value })}
                  />
                  {others.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {others.slice(0, 5).map((c) => (
                        <button key={c} type="button" className="rounded-full border border-line px-2 py-0.5 text-xs hover:bg-surface" onClick={() => setVals({ ...vals, [k]: c })} title="Выбрать этот вариант">
                          {c.length > 60 ? c.slice(0, 60) + "…" : c}
                        </button>
                      ))}
                    </div>
                  )}
                </Field>
              );
            })}
          </div>
          {res.bank_accounts.length > 1 && (
            <p className="text-xs text-muted">
              Найдено счетов: <Badge>{res.bank_accounts.length}</Badge> — {res.bank_accounts.map((a) => a.iik).join(", ")}
            </p>
          )}
          {res.extra.length > 0 && (
            <div className="rounded border border-line p-2 text-xs">
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" checked={takeExtra} onChange={(e) => setTakeExtra(e.target.checked)} />
                Добавить нераспознанные строки в заметки
              </label>
              <ul className="mt-1 max-h-28 list-disc overflow-auto pl-5 text-muted">
                {res.extra.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setRes(null)}>
              ← Изменить текст
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const values = Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, (v || "").trim()]));
                if (values.bin && !/^\d{12}$/.test(values.bin)) {
                  toast.err("ИИН/БИН должен состоять из 12 цифр");
                  return;
                }
                onApply({ values, extra: takeExtra ? res.extra : [], bank_accounts: res.bank_accounts });
                reset();
              }}
            >
              Подставить в форму
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
