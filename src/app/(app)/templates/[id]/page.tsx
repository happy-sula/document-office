"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { DOC_TYPES, ITEM_FIELDS, docTypeLabel } from "@/lib/doctypes";
import { itemVariablesFor, schemaFor, variablesFor } from "@/lib/docSchemas";
import { Badge, Button, Card, Field, Input, PageHeader, Select, Spinner, useToast } from "@/components/ui";

type Detected = { sheet?: string; ref?: string; row?: number; col?: string; text: string; kind: string; suggestion: string; header?: string };
type Mapping = {
  format: "xlsx" | "docx" | "pdf";
  cells?: Record<string, string>;
  items?: { sheet: string; row: number; columns: Record<string, string> };
  replacements?: { find: string; expr: string }[];
  pdf?: { fitWidth?: boolean; onePage?: boolean; orientation?: "auto" | "portrait" | "landscape" };
};
type T = {
  id: string;
  name: string;
  doc_type: string;
  format: string;
  company_id: string | null;
  company_name: string | null;
  is_default: boolean;
  archived: boolean;
  current_version: number;
  mapping: Mapping;
  detected: { fields: Detected[]; sheets?: string[]; items: Mapping["items"] | null; docxLoops?: string[] };
  versions: { id: string; version: number; comment: string; created_at: string; file_id: string; original_file_id: string; original_name: string }[];
  file_id: string;
};
type Analysis = {
  docType: string;
  used: string[];
  unknown: string[];
  missingExpected: { key: string; label: string }[];
  foreignItemVars: string[];
  hardcoded: { ref: string; text: string; what: string }[];
  itemRow: number | null;
};

export default function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const [t, setT] = useState<T | null>(null);
  const [m, setM] = useState<Mapping | null>(null);
  const [companies, setCompanies] = useState<{ id: string; short_name: string }[]>([]);
  const [busy, setBusy] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [newCell, setNewCell] = useState({ ref: "", expr: "" });
  const [newRep, setNewRep] = useState({ find: "", expr: "" });
  const [newCol, setNewCol] = useState("");
  const [an, setAn] = useState<Analysis | null>(null);

  const load = useCallback(async () => {
    const r = await apiFetch<T>(`/api/templates/${id}`);
    setT(r);
    setM(JSON.parse(JSON.stringify(r.mapping || { format: r.format })));
    if (r.format !== "pdf") apiFetch<Analysis>(`/api/templates/${id}/check`).then(setAn).catch(() => setAn(null));
  }, [id]);
  useEffect(() => {
    load();
    apiFetch<{ id: string; short_name: string }[]>("/api/companies").then(setCompanies);
  }, [load]);

  if (!t || !m) return <Spinner />;

  const sheet0 = t.detected?.sheets?.[0] || "";
  const cellKey = (f: Detected) => `${f.sheet}!${f.ref}`;
  const nonItem = (t.detected?.fields || []).filter((f) => f.kind !== "item" && f.kind !== "docx_variable" && f.kind !== "docx_placeholder");
  const itemFields = (t.detected?.fields || []).filter((f) => f.kind === "item");
  const schema = schemaFor(t.doc_type);
  const typeVars = variablesFor(t.doc_type);
  const typeItemVars = itemVariablesFor(t.doc_type);
  const itemLabel = (expr: string) => ITEM_FIELDS.find((i) => `{{${i.key}}}` === expr)?.label || expr;
  const extraCells = Object.keys(m.cells || {}).filter((k) => !nonItem.some((f) => cellKey(f) === k));

  async function saveMeta(patch: Record<string, unknown>) {
    try {
      await apiFetch(`/api/templates/${id}`, { method: "PUT", json: patch });
      toast.ok("Сохранено");
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function saveMapping() {
    setBusy("save");
    try {
      await apiFetch(`/api/templates/${id}`, { method: "PUT", json: { mapping: m, comment: "Настройка полей" } });
      toast.ok("Поля сохранены (новая версия шаблона)");
      await load();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }

  async function preview() {
    setBusy("preview");
    try {
      const res = await fetch(`/api/templates/${id}/preview`, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "DocumentOffice" }, body: JSON.stringify({}) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Ошибка");
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(URL.createObjectURL(await res.blob()));
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }

  const setCell = (key: string, expr: string) => setM({ ...m, cells: { ...(m.cells || {}), [key]: expr } });
  const delCell = (key: string) => {
    const c = { ...(m.cells || {}) };
    delete c[key];
    setM({ ...m, cells: c });
  };

  return (
    <>
      <div className="mb-2 text-sm text-muted">
        <Link href="/templates" className="hover:text-ink">
          Шаблоны
        </Link>
      </div>
      <PageHeader
        title={t.name}
        subtitle={`${t.format.toUpperCase()} · версия ${t.current_version}${t.company_name ? ` · ${t.company_name}` : " · общий"}`}
        actions={
          <>
            <a className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface" href={`/api/files/${t.versions[0]?.original_file_id || t.file_id}`}>
              Скачать оригинал
            </a>
            {t.format !== "pdf" && (
              <Button onClick={preview} loading={busy === "preview"}>
                Проверить на примере
              </Button>
            )}
            {t.format !== "pdf" && (
              <Button variant="primary" onClick={saveMapping} loading={busy === "save"}>
                Сохранить поля
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-4">
          {an && <AnalysisCard an={an} docType={t.doc_type} />}
          <Card title="Параметры">
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <Field label="Название">
                <Input defaultValue={t.name} onBlur={(e) => e.target.value !== t.name && saveMeta({ name: e.target.value })} />
              </Field>
              <Field label="Тип">
                <Select value={t.doc_type} onChange={(e) => saveMeta({ doc_type: e.target.value })}>
                  {DOC_TYPES.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Компания">
                <Select value={t.company_id || ""} onChange={(e) => saveMeta({ company_id: e.target.value || null })}>
                  <option value="">Общий</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.short_name}
                    </option>
                  ))}
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={t.is_default} onChange={(e) => saveMeta({ is_default: e.target.checked })} /> По умолчанию
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={t.archived} onChange={(e) => saveMeta({ archived: e.target.checked })} /> В архиве
              </label>
              <label className="cursor-pointer text-sm text-accent">
                Загрузить новую версию файла
                <input
                  type="file"
                  className="hidden"
                  accept=".docx,.xlsx,.xlsm,.doc,.xls"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const fd = new FormData();
                    fd.append("file", f);
                    try {
                      await apiFetch(`/api/templates/${id}/version`, { method: "POST", body: fd });
                      toast.ok("Новая версия загружена, поля найдены заново");
                      load();
                    } catch (er) {
                      toast.err(er);
                    }
                  }}
                />
              </label>
            </div>
          </Card>

          {t.format === "pdf" && (
            <Card title="PDF-образец">
              <p className="p-4 text-sm text-muted">PDF хранится как визуальный образец и не используется для генерации. Загрузите DOCX или XLSX с тем же оформлением.</p>
            </Card>
          )}

          {t.format === "xlsx" && (
            <>
              <Card title="Поля документа">
                <p className="border-b border-line px-4 py-2 text-xs text-muted">
                  Для каждой ячейки задайте, что в неё подставить. Можно смешивать текст и переменные: «Счет на оплату №{"{{document_number}}"} от {"{{document_date}}"}». Пустое значение — ячейка останется как в шаблоне.
                </p>
                <div className="divide-y divide-line">
                  {nonItem.map((f) => {
                    const key = cellKey(f);
                    return (
                      <div key={key} className="grid gap-2 px-4 py-2.5 sm:grid-cols-[90px_1fr_1fr] sm:items-center">
                        <div className="text-xs text-muted">
                          <Badge color="slate">{f.ref}</Badge> {f.kind === "total" ? "итог" : f.kind === "formula" ? "формула" : ""}
                        </div>
                        <div className="truncate text-sm text-muted" title={f.text}>
                          {f.text || "(пусто)"}
                        </div>
                        <div className="flex gap-1">
                          <Input value={m.cells?.[key] ?? ""} placeholder="не изменять" onChange={(e) => (e.target.value ? setCell(key, e.target.value) : delCell(key))} />
                        </div>
                      </div>
                    );
                  })}
                  {extraCells.map((key) => (
                    <div key={key} className="grid gap-2 px-4 py-2.5 sm:grid-cols-[90px_1fr_32px] sm:items-center">
                      <Badge color="blue">{key.split("!")[1]}</Badge>
                      <Input value={m.cells?.[key] ?? ""} onChange={(e) => setCell(key, e.target.value)} />
                      <button className="text-muted hover:text-red-600" onClick={() => delCell(key)}>
                        ✕
                      </button>
                    </div>
                  ))}
                  <div className="grid gap-2 bg-surface px-4 py-2.5 sm:grid-cols-[90px_1fr_auto]">
                    <Input placeholder="B12" value={newCell.ref} onChange={(e) => setNewCell({ ...newCell, ref: e.target.value.toUpperCase() })} />
                    <Input placeholder="{{client_name}}" value={newCell.expr} onChange={(e) => setNewCell({ ...newCell, expr: e.target.value })} />
                    <Button
                      size="sm"
                      onClick={() => {
                        if (!/^[A-Z]{1,3}\d+$/.test(newCell.ref)) return toast.err("Укажите ячейку, например B12");
                        setCell(`${sheet0}!${newCell.ref}`, newCell.expr);
                        setNewCell({ ref: "", expr: "" });
                      }}
                    >
                      + Ячейка
                    </Button>
                  </div>
                </div>
              </Card>

              <Card title="Таблица позиций (повторяющаяся строка)">
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Строка-образец">
                      <Input
                        type="number"
                        className="w-28"
                        value={m.items?.row ?? ""}
                        onChange={(e) =>
                          setM({ ...m, items: e.target.value ? { sheet: m.items?.sheet || sheet0, row: Number(e.target.value), columns: m.items?.columns || {} } : undefined })
                        }
                      />
                    </Field>
                    <p className="max-w-md text-xs text-muted">Строка копируется для каждой позиции, всё что ниже сдвигается вниз вместе с оформлением, объединениями и формулами итогов.</p>
                  </div>
                  {m.items && (
                    <div className="divide-y divide-line rounded border border-line">
                      {[...new Set([...itemFields.filter((f) => f.row === m.items!.row).map((f) => f.col!), ...Object.keys(m.items.columns)])].map((col) => {
                        const f = itemFields.find((x) => x.col === col && x.row === m.items!.row);
                        return (
                          <div key={col} className="grid gap-2 px-3 py-2 sm:grid-cols-[60px_1fr_220px] sm:items-center">
                            <Badge color="slate">{col}</Badge>
                            <span className="truncate text-sm text-muted">{f?.header || f?.text || ""}</span>
                            <Select
                              value={m.items!.columns[col] || ""}
                              onChange={(e) => {
                                const cols = { ...m.items!.columns };
                                if (e.target.value) cols[col] = e.target.value;
                                else delete cols[col];
                                setM({ ...m, items: { ...m.items!, columns: cols } });
                              }}
                            >
                              <option value="">— не заполнять —</option>
                              {typeItemVars.map((i) => (
                                <option key={i.key} value={`{{${i.key}}}`}>
                                  {i.label}
                                </option>
                              ))}
                              {m.items!.columns[col] && !typeItemVars.some((i) => `{{${i.key}}}` === m.items!.columns[col]) && (
                                <option value={m.items!.columns[col]}>{itemLabel(m.items!.columns[col])} (не для этого типа)</option>
                              )}
                            </Select>
                          </div>
                        );
                      })}
                      <div className="flex flex-wrap items-center gap-2 bg-surface px-3 py-2">
                        <div className="w-24">
                          <Input placeholder="K" value={newCol} onChange={(e) => setNewCol(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />
                        </div>
                        <Button
                          size="sm"
                          onClick={() => {
                            if (!/^[A-Z]{1,3}$/.test(newCol)) return toast.err("Укажите букву столбца, например K");
                            if (m.items!.columns[newCol]) return toast.err("Этот столбец уже есть");
                            setM({ ...m, items: { ...m.items!, columns: { ...m.items!.columns, [newCol]: `{{${typeItemVars[0]?.key || "item.name"}}}` } } });
                            setNewCol("");
                          }}
                        >
                          + Столбец
                        </Button>
                        <span className="text-xs text-muted">Любой столбец строки-образца можно связать с полем позиции, даже если в шаблоне там пусто.</span>
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              <Card title="PDF">
                <div className="flex flex-wrap gap-4 p-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={m.pdf?.fitWidth ?? false} onChange={(e) => setM({ ...m, pdf: { ...m.pdf, fitWidth: e.target.checked } })} /> Вписать по ширине страницы
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={m.pdf?.onePage ?? false} disabled={!m.pdf?.fitWidth} onChange={(e) => setM({ ...m, pdf: { ...m.pdf, onePage: e.target.checked } })} /> Уместить на одну страницу
                  </label>
                  <label className="flex items-center gap-2">
                    Ориентация
                    <Select className="w-40" value={m.pdf?.orientation || "auto"} onChange={(e) => setM({ ...m, pdf: { ...m.pdf, orientation: e.target.value as "auto" } })}>
                      <option value="auto">Как в шаблоне</option>
                      <option value="portrait">Книжная</option>
                      <option value="landscape">Альбомная</option>
                    </Select>
                  </label>
                </div>
              </Card>
            </>
          )}

          {t.format === "docx" && (
            <Card title="Поля документа">
              <div className="space-y-3 p-4 text-sm">
                <p className="text-xs text-muted">
                  Метки вида {"{{client_name}}"} подставляются автоматически. Таблица позиций: строка с {"{{#items}}"} … {"{{/items}}"} и полями {"{{item.name}}"}, {"{{item.quantity}}"} и т.д.
                  Найденные в тексте заполнители «[…]», «___» можно связать с переменными ниже — форматирование текста сохранится.
                </p>
                {t.detected.fields.filter((f) => f.kind === "docx_variable").length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {t.detected.fields
                      .filter((f) => f.kind === "docx_variable")
                      .map((f) => (
                        <Badge key={f.text} color="blue">
                          {f.text}
                        </Badge>
                      ))}
                  </div>
                )}
                <div className="divide-y divide-line rounded border border-line">
                  {(m.replacements || []).map((r, i) => (
                    <div key={i} className="grid gap-2 px-3 py-2 sm:grid-cols-[1fr_1fr_32px] sm:items-center">
                      <Input value={r.find} onChange={(e) => setM({ ...m, replacements: m.replacements!.map((x, j) => (j === i ? { ...x, find: e.target.value } : x)) })} />
                      <Input value={r.expr} onChange={(e) => setM({ ...m, replacements: m.replacements!.map((x, j) => (j === i ? { ...x, expr: e.target.value } : x)) })} />
                      <button className="text-muted hover:text-red-600" onClick={() => setM({ ...m, replacements: m.replacements!.filter((_, j) => j !== i) })}>
                        ✕
                      </button>
                    </div>
                  ))}
                  <div className="grid gap-2 bg-surface px-3 py-2 sm:grid-cols-[1fr_1fr_auto]">
                    <Input placeholder="Текст в документе, напр. [Наименование заказчика]" value={newRep.find} onChange={(e) => setNewRep({ ...newRep, find: e.target.value })} />
                    <Input placeholder="{{client_name}}" value={newRep.expr} onChange={(e) => setNewRep({ ...newRep, expr: e.target.value })} />
                    <Button
                      size="sm"
                      onClick={() => {
                        if (!newRep.find) return;
                        setM({ ...m, replacements: [...(m.replacements || []), newRep] });
                        setNewRep({ find: "", expr: "" });
                      }}
                    >
                      + Замена
                    </Button>
                  </div>
                </div>
                {t.detected.fields.filter((f) => f.kind === "docx_placeholder" && !f.suggestion).length > 0 && (
                  <p className="text-xs text-amber-700">
                    Не распознаны: {t.detected.fields.filter((f) => f.kind === "docx_placeholder" && !f.suggestion).map((f) => f.text).join(", ")}
                  </p>
                )}
              </div>
            </Card>
          )}

          <Card title="Версии шаблона">
            <ul className="divide-y divide-line text-sm">
              {t.versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span>
                    v{v.version} · {v.comment} <span className="text-xs text-muted">{fmtDateTime(v.created_at)}</span>
                  </span>
                  <a className="text-xs text-accent" href={`/api/files/${v.file_id}`}>
                    {v.original_name}
                  </a>
                </li>
              ))}
            </ul>
            <p className="border-t border-line px-4 py-2 text-xs text-muted">Созданные документы хранят свою версию шаблона и не меняются при правке шаблона.</p>
          </Card>
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card title={`Переменные: ${schema.title}`}>
            <div className="max-h-[70vh] overflow-auto p-2 text-xs">
              {[...[...new Set(typeVars.map((v) => v.group))].map((g) => ({ g, list: typeVars.filter((v) => v.group === g) })), { g: "Строка позиции", list: typeItemVars.map((v) => ({ ...v, group: "Строка позиции" })) }].map(({ g, list }) => (
                <div key={g} className="mb-2">
                  <div className="px-2 py-1 font-medium text-muted">{g}</div>
                  {list.map((v) => (
                    <button
                      key={v.key}
                      className="block w-full rounded px-2 py-1 text-left hover:bg-surface"
                      title="Скопировать"
                      onClick={() => {
                        navigator.clipboard?.writeText(`{{${v.key}}}`);
                        toast.info(`Скопировано {{${v.key}}}`);
                      }}
                    >
                      <code className={an?.used.includes(v.key) ? "text-green-700" : "text-accent"}>{`{{${v.key}}}`}</code>
                      <span className="block text-muted">{v.label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </Card>
        </aside>
      </div>

      {pdfUrl && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/50 p-2 sm:p-6" onClick={() => setPdfUrl(null)}>
          <div className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-3 py-2 text-sm">
              <span className="font-medium">Пример заполнения (сохранённая версия шаблона)</span>
              <button onClick={() => setPdfUrl(null)}>✕</button>
            </div>
            <iframe src={pdfUrl} className="flex-1" title="PDF" />
          </div>
        </div>
      )}
    </>
  );
}

function AnalysisCard({ an, docType }: { an: Analysis; docType: string }) {
  const problems = an.unknown.length + an.foreignItemVars.length + an.hardcoded.length;
  const ok = problems === 0 && an.missingExpected.length === 0;
  return (
    <Card title={`Проверка шаблона: ${docTypeLabel(docType)}`}>
      <div className="space-y-2 p-4 text-sm">
        {ok && <p className="text-green-700">Шаблон соответствует типу документа: все основные поля есть, лишних и неизвестных переменных нет, реквизиты не зашиты в текст.</p>}
        {an.unknown.length > 0 && (
          <p className="text-red-600">
            Неизвестные переменные (в документе будут пустыми): {an.unknown.map((v) => `{{${v}}}`).join(", ")}
          </p>
        )}
        {an.foreignItemVars.length > 0 && (
          <p className="text-red-600">
            Поля позиций другого типа документа (здесь не заполняются): {an.foreignItemVars.map((v) => `{{${v}}}`).join(", ")}
          </p>
        )}
        {an.hardcoded.length > 0 && (
          <div className="text-amber-700">
            Реквизиты записаны в шаблон текстом — при другой компании или смене данных они не обновятся. Замените на переменные:
            <ul className="ml-4 list-disc">
              {an.hardcoded.map((h) => (
                <li key={h.ref}>
                  <b>{h.ref}</b> — {h.what}: «{h.text}»
                </li>
              ))}
            </ul>
          </div>
        )}
        {an.missingExpected.length > 0 && (
          <p className="text-amber-700">Не выведены в шаблоне (необязательно, но обычно нужны): {an.missingExpected.map((v) => v.label).join(", ")}</p>
        )}
        <p className="text-xs text-muted">
          {an.itemRow ? `Таблица позиций: строка ${an.itemRow}, итоги ниже растут вместе с числом строк.` : "Таблица позиций не задана."} Используется переменных: {an.used.length}.
        </p>
      </div>
    </Card>
  );
}
