"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { apiFetch, fmtMoney, todayAlmaty } from "@/lib/client";
import { DOC_TYPES, docTypeLabel } from "@/lib/doctypes";
import { Badge, Button, Card, Field, Input, Select, Spinner, Textarea, cx, useToast } from "./ui";

type Company = { id: string; short_name: string; full_name: string; bin: string; vat_payer: boolean; vat_rate: string; drive_folder_name: string | null };
type Template = { id: string; name: string; doc_type: string; company_id: string | null; company_name: string | null; format: string; is_default: boolean };
type Client = { id: string; name: string; bin: string; address: string; contract: string };
type Item = { name: string; code?: string; unit: string; quantity: string; unit_price: string };

export type EditorDoc = {
  company_id: string;
  doc_type: string;
  template_id: string | null;
  client_id: string | null;
  client: { name: string; bin: string; address: string; phone?: string; email?: string; bank_name?: string; bik?: string; iik?: string; director_name?: string };
  save_client: boolean;
  number: string;
  date: string;
  items: Item[];
  fields: Record<string, string>;
  extra: Record<string, string>;
  basis_document_id?: string | null;
  order_id?: string | null;
  due_date?: string | null;
};
type OrderOpt = { id: string; number: string; title: string; company_id: string | null; client_id: string | null; status: string };

const emptyItem = (): Item => ({ name: "", unit: "шт", quantity: "1", unit_price: "" });

// client-side mirror of the server arithmetic (display only; the server recalculates)
function toCents(v: string) {
  const n = Number(String(v || "0").replace(/\s/g, "").replace(",", "."));
  return isFinite(n) ? Math.round(n * 100) : 0;
}
function lineCents(it: Item) {
  const q = Number(String(it.quantity || "0").replace(",", "."));
  return isFinite(q) ? Math.round(q * toCents(it.unit_price)) : 0;
}

export function DocumentEditor({ mode, docId, initial }: { mode: "new" | "draft" | "revise"; docId?: string; initial?: Partial<EditorDoc> }) {
  const router = useRouter();
  const toast = useToast();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [orders, setOrders] = useState<OrderOpt[]>([]);
  const [d, setD] = useState<EditorDoc>({
    company_id: "",
    doc_type: "invoice",
    template_id: null,
    client_id: null,
    client: { name: "", bin: "", address: "" },
    save_client: true,
    number: "",
    date: todayAlmaty(),
    items: [emptyItem()],
    // АВР: «Дата выполнения работ» = «-», если пользователь не указал другую
    fields: { contract: "Без договора", work_date_mode: "dash" },
    extra: {},
    ...initial,
  });
  const [nextNumber, setNextNumber] = useState("");
  const [target, setTarget] = useState<{ ok: boolean; path?: string; fileBase?: string; create?: string | null; note?: string; reason?: string } | null>(null);
  const [busy, setBusy] = useState<"" | "draft" | "generate" | "preview">("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [clientQuery, setClientQuery] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  const set = <K extends keyof EditorDoc>(k: K, v: EditorDoc[K]) => setD((x) => ({ ...x, [k]: v }));
  const setField = (k: string, v: string) => setD((x) => ({ ...x, fields: { ...x.fields, [k]: v } }));

  useEffect(() => {
    apiFetch<Company[]>("/api/companies").then((cs) => {
      setCompanies(cs);
      setD((x) => (x.company_id || cs.length !== 1 ? x : { ...x, company_id: cs[0].id }));
    });
    apiFetch<Client[]>("/api/clients").then(setClients);
    apiFetch<OrderOpt[]>("/api/orders?limit=300").then(setOrders).catch(() => setOrders([]));
  }, []);

  // templates for the selected company + type (company-bound first, then shared)
  useEffect(() => {
    if (!d.company_id) return setTemplates([]);
    apiFetch<Template[]>(`/api/templates?company_id=${d.company_id}&doc_type=${d.doc_type}`).then((ts) => {
      setTemplates(ts);
      setD((x) => {
        if (x.template_id && ts.some((t) => t.id === x.template_id)) return x;
        const best = ts.find((t) => t.company_id === x.company_id && t.is_default) || ts.find((t) => t.company_id === x.company_id) || ts.find((t) => t.is_default) || ts[0];
        return { ...x, template_id: best?.id ?? null };
      });
    });
  }, [d.company_id, d.doc_type]);

  useEffect(() => {
    if (!d.company_id || mode === "revise") return;
    apiFetch<{ number: string }>(`/api/documents/next-number?company_id=${d.company_id}&doc_type=${d.doc_type}&date=${d.date}`)
      .then((r) => setNextNumber(r.number))
      .catch(() => setNextNumber(""));
  }, [d.company_id, d.doc_type, d.date, mode]);

  useEffect(() => {
    if (!d.company_id || mode === "revise") return setTarget(null);
    const t = setTimeout(() => {
      const p = new URLSearchParams({ company_id: d.company_id, doc_type: d.doc_type, date: d.date, client: d.client.name, number: d.number || nextNumber });
      apiFetch<typeof target>(`/api/documents/new/target?${p}`)
        .then(setTarget)
        .catch(() => setTarget(null));
    }, 500);
    return () => clearTimeout(t);
  }, [d.company_id, d.doc_type, d.date, d.client.name, d.number, nextNumber, mode]);

  const company = companies.find((c) => c.id === d.company_id);
  const totalCents = d.items.reduce((a, it) => a + lineCents(it), 0);
  const vatCents = company?.vat_payer && Number(company.vat_rate) ? Math.round((totalCents * Number(company.vat_rate)) / (100 + Number(company.vat_rate))) : 0;
  const filteredClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return clients.slice(0, 8);
    return clients.filter((c) => c.name.toLowerCase().includes(q) || c.bin.includes(q)).slice(0, 8);
  }, [clients, clientQuery]);

  const payload = () => ({ ...d, items: d.items.filter((i) => i.name.trim() || i.unit_price) });

  function validate(forGenerate: boolean) {
    const e: string[] = [];
    if (!d.company_id) e.push("Выберите компанию");
    if (forGenerate) {
      if (!d.template_id) e.push("Выберите шаблон (загрузите его в разделе «Шаблоны»)");
      if (!d.client.name.trim()) e.push("Укажите заказчика");
      if (["invoice", "avr", "waybill", "offer", "esf"].includes(d.doc_type) && !payload().items.length) e.push("Добавьте позицию");
      payload().items.forEach((it, i) => {
        if (!it.name.trim()) e.push(`Позиция ${i + 1}: наименование`);
        if (!(Number(String(it.quantity).replace(",", ".")) > 0)) e.push(`Позиция ${i + 1}: количество`);
      });
      if (d.client.bin && !/^\d{12}$/.test(d.client.bin)) e.push("ИИН/БИН заказчика — 12 цифр");
    }
    setErrors(e);
    return e.length === 0;
  }

  async function saveDraft(): Promise<string | null> {
    if (!validate(false)) return null;
    setBusy("draft");
    try {
      if (mode === "new" && !docId) {
        const r = await apiFetch<{ id: string }>("/api/documents", { method: "POST", json: payload() });
        return r.id;
      }
      await apiFetch(`/api/documents/${docId}`, { method: "PUT", json: payload() });
      return docId!;
    } catch (e) {
      toast.err(e);
      return null;
    } finally {
      setBusy("");
    }
  }

  /** Second short request: save to Google Drive and the registry. */
  async function pushToDrive(id: string): Promise<string> {
    try {
      const d = await apiFetch<{ status: string; error?: string }>(`/api/documents/${id}/drive`, { method: "POST" });
      if (d.status === "synced") return ", сохранён в Google Drive";
      if (d.status === "conflict") return ", в Drive сохранён отдельным файлом (оригинал был изменён)";
      if (d.status === "pending") return ". Google Drive не подключён — отправите позже";
      return d.error ? `. Drive: ${d.error}` : "";
    } catch (e) {
      return `. Drive: ${(e as Error).message}`;
    }
  }

  async function generate() {
    if (!validate(true)) return;
    if (mode === "revise") {
      if (!reason.trim()) return setErrors(["Укажите причину изменения — будет создана новая версия"]);
      setBusy("generate");
      try {
        const r = await apiFetch<{ version: number; pdf: { ok: boolean; error?: string } }>(`/api/documents/${docId}/revise?drive=0`, { method: "POST", json: { data: payload(), reason } });
        const drive = r.pdf?.ok ? await pushToDrive(docId!) : `. PDF: ${r.pdf?.error}`;
        toast.ok(`Сохранена версия ${r.version}${drive}`);
        router.push(`/documents/${docId}`);
      } catch (e) {
        toast.err(e);
      } finally {
        setBusy("");
      }
      return;
    }
    const id = await saveDraft();
    if (!id) return;
    setBusy("generate");
    try {
      const r = await apiFetch<{ number: string; pdf: { ok: boolean; error?: string } }>(`/api/documents/${id}/finalize?drive=0`, { method: "POST" });
      const drive = r.pdf?.ok ? await pushToDrive(id) : `. PDF пока не создан: ${r.pdf?.error}`;
      toast.ok(`Документ №${r.number} сформирован${drive}`);
      router.push(`/documents/${id}`);
    } catch (e) {
      toast.err(e);
      if (mode === "new") router.replace(`/documents/${id}/edit`);
    } finally {
      setBusy("");
    }
  }

  async function preview() {
    if (!validate(true)) return;
    setBusy("preview");
    try {
      const res = await fetch("/api/documents/preview", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "DocumentOffice" }, body: JSON.stringify(payload()) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Ошибка предпросмотра");
      const blob = await res.blob();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }

  const pickClient = (c: Client) => {
    setD((x) => ({ ...x, client_id: c.id, client: { name: c.name, bin: c.bin, address: c.address }, fields: { ...x.fields, contract: c.contract || x.fields.contract } }));
    setClientQuery("");
  };

  const sectionNo = (n: number, t: string) => (
    <span className="flex items-center gap-2">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{n}</span>
      {t}
    </span>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <Card title={sectionNo(1, "Компания и документ")}>
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            <Field label="Компания">
              <Select value={d.company_id} onChange={(e) => set("company_id", e.target.value)} disabled={mode === "revise"}>
                <option value="">— выберите —</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.short_name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Тип документа">
              <Select value={d.doc_type} onChange={(e) => set("doc_type", e.target.value)} disabled={mode === "revise"}>
                {DOC_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Шаблон"
              className="sm:col-span-2"
              hint={!templates.length && d.company_id ? <Link className="text-accent" href="/templates">Нет шаблонов этого типа — загрузите в разделе «Шаблоны»</Link> : undefined}
            >
              <Select value={d.template_id || ""} onChange={(e) => set("template_id", e.target.value || null)}>
                <option value="">— выберите —</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.format.toUpperCase()} {t.company_id ? "" : "(общий)"}
                    {t.is_default ? " · по умолчанию" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Номер" hint={mode === "revise" ? "Номер созданного документа не меняется" : `Пусто — автоматически: ${nextNumber || "…"}`}>
              <Input value={d.number} onChange={(e) => set("number", e.target.value)} placeholder={nextNumber} disabled={mode === "revise"} />
            </Field>
            <Field label="Дата">
              <Input type="date" value={d.date} onChange={(e) => set("date", e.target.value)} />
            </Field>
            {d.doc_type === "invoice" && (
              <Field label="Срок оплаты" hint="После этой даты неоплаченный счёт считается просроченным">
                <Input type="date" value={d.due_date || ""} onChange={(e) => set("due_date", e.target.value || null)} />
              </Field>
            )}
            <Field label="Заказ" hint="Документ автоматически появится в карточке заказа" className={d.doc_type === "invoice" ? "" : "sm:col-span-2"}>
              <Select value={d.order_id || ""} onChange={(e) => set("order_id", e.target.value || null)}>
                <option value="">— без заказа —</option>
                {orders
                  .filter((o) => o.id === d.order_id || (!["closed", "cancelled"].includes(o.status) && (!o.company_id || !d.company_id || o.company_id === d.company_id)))
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.number} · {o.title}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
        </Card>

        <Card title={sectionNo(2, "Заказчик")}>
          <div className="space-y-3 p-4">
            <div className="relative">
              <Input placeholder="Найти клиента по названию или БИН…" value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} />
              {clientQuery && (
                <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-line bg-white shadow-lg">
                  {filteredClients.length ? (
                    filteredClients.map((c) => (
                      <button key={c.id} className="block w-full px-3 py-2 text-left text-sm hover:bg-surface" onClick={() => pickClient(c)}>
                        {c.name} <span className="text-muted">{c.bin}</span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-sm text-muted">Не найдено — заполните данные ниже, клиент сохранится автоматически</div>
                  )}
                </div>
              )}
            </div>
            {d.client_id && (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Badge color="blue">Из справочника</Badge>
                <button className="hover:text-ink" onClick={() => setD((x) => ({ ...x, client_id: null }))}>
                  отвязать
                </button>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Наименование" className="sm:col-span-2">
                <Input value={d.client.name} onChange={(e) => set("client", { ...d.client, name: e.target.value })} placeholder="ТОО «Компания»" />
              </Field>
              <Field label="ИИН/БИН">
                <Input value={d.client.bin} inputMode="numeric" maxLength={12} onChange={(e) => set("client", { ...d.client, bin: e.target.value.replace(/\D/g, "") })} />
              </Field>
              <Field label="Договор">
                <Input value={d.fields.contract || ""} onChange={(e) => setField("contract", e.target.value)} />
              </Field>
              <Field label="Адрес" className="sm:col-span-2">
                <Input value={d.client.address} onChange={(e) => set("client", { ...d.client, address: e.target.value })} />
              </Field>
            </div>
            {!d.client_id && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={d.save_client} onChange={(e) => set("save_client", e.target.checked)} /> Сохранить клиента в справочник
              </label>
            )}
          </div>
        </Card>

        <Card title={sectionNo(3, "Позиции")} actions={<Button size="sm" onClick={() => set("items", [...d.items, emptyItem()])}>+ Строка</Button>}>
          <div className="p-2 sm:p-4">
            <div className="hidden grid-cols-[28px_1fr_70px_80px_110px_110px_28px] gap-2 px-1 pb-1 text-xs text-muted sm:grid">
              <span>№</span>
              <span>Наименование</span>
              <span>Ед.</span>
              <span>Кол-во</span>
              <span>Цена, ₸</span>
              <span className="text-right">Сумма</span>
              <span />
            </div>
            <div className="space-y-2">
              {d.items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr] gap-2 rounded-md border border-line p-2 sm:grid-cols-[28px_1fr_70px_80px_110px_110px_28px] sm:items-center sm:border-0 sm:p-0 sm:px-1">
                  <span className="hidden text-sm text-muted sm:block">{i + 1}</span>
                  <Input className="col-span-2 sm:col-span-1" placeholder="Наименование работ/услуг/товара" value={it.name} onChange={(e) => set("items", d.items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <Input placeholder="ед." value={it.unit} onChange={(e) => set("items", d.items.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} />
                  <Input inputMode="decimal" placeholder="1" value={it.quantity} onChange={(e) => set("items", d.items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                  <Input inputMode="decimal" placeholder="0" value={it.unit_price} onChange={(e) => set("items", d.items.map((x, j) => (j === i ? { ...x, unit_price: e.target.value } : x)))} />
                  <div className="flex items-center justify-between sm:block sm:text-right">
                    <span className="text-xs text-muted sm:hidden">Сумма</span>
                    <span className="text-sm font-medium tabular">{fmtMoney(lineCents(it) / 100)}</span>
                  </div>
                  <button className="text-sm text-muted hover:text-red-600" title="Удалить" onClick={() => set("items", d.items.length > 1 ? d.items.filter((_, j) => j !== i) : [emptyItem()])}>
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex justify-end gap-6 border-t border-line px-1 pt-3 text-sm">
              {vatCents > 0 && <span className="text-muted">в т.ч. НДС: {fmtMoney(vatCents / 100)}</span>}
              <span>
                Итого: <b className="tabular">{fmtMoney(totalCents / 100)}</b>
              </span>
            </div>
          </div>
        </Card>

        <Card title={sectionNo(4, "Дополнительно")}>
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            {d.doc_type === "avr" && (
              <>
                <Field label="Дата выполнения работ">
                  <Select value={d.fields.work_date_mode || "current"} onChange={(e) => setField("work_date_mode", e.target.value)}>
                    <option value="current">Дата документа</option>
                    <option value="manual">Указать вручную</option>
                    <option value="dash">Прочерк «-»</option>
                  </Select>
                </Field>
                {d.fields.work_date_mode === "manual" && (
                  <Field label="Дата выполнения">
                    <Input type="date" value={d.fields.work_date || ""} onChange={(e) => setField("work_date", e.target.value)} />
                  </Field>
                )}
              </>
            )}
            <Field label="Основание" className="sm:col-span-2">
              <Input value={d.fields.basis || ""} onChange={(e) => setField("basis", e.target.value)} placeholder="Например: Счёт на оплату №105 от 02.12.2026" />
            </Field>
            {d.doc_type === "contract" && (
              <>
                <Field label="Предмет договора" className="sm:col-span-2">
                  <Textarea value={d.fields.contract_subject || ""} onChange={(e) => setField("contract_subject", e.target.value)} />
                </Field>
                <Field label="Порядок оплаты">
                  <Textarea value={d.fields.payment_terms || ""} onChange={(e) => setField("payment_terms", e.target.value)} />
                </Field>
                <Field label="Сроки">
                  <Textarea value={d.fields.deadline || ""} onChange={(e) => setField("deadline", e.target.value)} />
                </Field>
                <Field label="Ответственность" className="sm:col-span-2" hint="Подставляется в шаблон, только если в нём есть {{liability}}. Юридический текст шаблона не изменяется.">
                  <Textarea value={d.fields.liability || ""} onChange={(e) => setField("liability", e.target.value)} />
                </Field>
              </>
            )}
            <Field label="Примечание" className="sm:col-span-2">
              <Input value={d.fields.notes || ""} onChange={(e) => setField("notes", e.target.value)} />
            </Field>
          </div>
        </Card>
      </div>

      <aside className="space-y-3 lg:sticky lg:top-6 lg:self-start">
        <Card title="Проверка и генерация">
          <div className="space-y-3 p-4 text-sm">
            <div className="space-y-1">
              <Row k="Документ" v={`${docTypeLabel(d.doc_type)} №${d.number || nextNumber || "…"}`} />
              <Row k="Компания" v={company?.short_name || "—"} />
              <Row k="Заказчик" v={d.client.name || "—"} />
              <Row k="Сумма" v={<b>{fmtMoney(totalCents / 100)}</b>} />
            </div>
            {mode !== "revise" && (
              <div className="rounded-md bg-surface p-2.5 text-xs">
                <div className="mb-0.5 font-medium text-ink">Google Drive</div>
                {!target ? (
                  <span className="text-muted">—</span>
                ) : !target.ok ? (
                  <span className="text-muted">{target.reason}</span>
                ) : (
                  <div className="space-y-1 text-muted">
                    <div className="break-words">📁 {target.path}{target.create ? <> / <b className="text-ink">{target.create}</b> (будет создана)</> : null}</div>
                    <div className="break-words">📄 {target.fileBase}.pdf</div>
                    {target.note && <div className="text-amber-700">{target.note}</div>}
                  </div>
                )}
              </div>
            )}
            {mode === "revise" && (
              <Field label="Причина изменения" hint="Будет создана новая версия; предыдущая сохранится в истории и в Drive">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Исправлена цена" />
              </Field>
            )}
            {errors.length > 0 && (
              <ul className="list-disc space-y-0.5 rounded-md bg-red-50 py-2 pl-6 pr-2 text-xs text-red-700">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={generate} loading={busy === "generate"} disabled={Boolean(busy)}>
                {mode === "revise" ? "Сохранить новую версию" : "Сформировать документ"}
              </Button>
              <Button onClick={preview} loading={busy === "preview"} disabled={Boolean(busy)}>
                Предпросмотр PDF
              </Button>
              {mode !== "revise" && (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    const id = await saveDraft();
                    if (id) {
                      toast.ok("Черновик сохранён");
                      if (mode === "new") router.replace(`/documents/${id}/edit`);
                    }
                  }}
                  loading={busy === "draft"}
                  disabled={Boolean(busy)}
                >
                  Сохранить черновик
                </Button>
              )}
            </div>
          </div>
        </Card>
      </aside>

      {previewUrl && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/50 p-2 sm:p-6" onClick={() => setPreviewUrl(null)}>
          <div className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-3 py-2 text-sm">
              <span className="font-medium">Предпросмотр (номер предварительный)</span>
              <div className="flex gap-2">
                <a className="text-accent" href={previewUrl} target="_blank" rel="noopener noreferrer">
                  Открыть отдельно
                </a>
                <button onClick={() => setPreviewUrl(null)}>✕</button>
              </div>
            </div>
            <iframe src={previewUrl} className="flex-1" title="PDF" />
          </div>
        </div>
      )}
      {busy === "generate" && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-white/60">
          <div className={cx("flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-3 text-sm shadow")}>
            <Spinner /> Формирую документ и сохраняю в Google Drive…
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted">{k}</span>
      <span className="truncate text-right">{v}</span>
    </div>
  );
}
