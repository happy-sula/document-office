"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, fmtMoney, todayAlmaty } from "@/lib/client";
import { DOC_TYPES, docTypeLabel } from "@/lib/doctypes";
import { CLIENT_FIELD_LABELS, MAIN_DOC_TYPES, checkDocument, fieldKeys, schemaFor, type ClientField, type CheckResult } from "@/lib/docSchemas";
import type { CompanySnap } from "@/server/context";
import { Badge, Button, Card, Field, Input, Select, Spinner, cx, useToast } from "./ui";
import { ItemsTable, calcItems, emptyItem, type FormItem } from "./docForms/ItemsTable";
import { ClientFields, CompanyRoleCard, FieldBlock, type Party } from "./docForms/Blocks";

type Company = CompanySnap & { id: string; drive_folder_name: string | null };
type Template = { id: string; name: string; doc_type: string; company_id: string | null; company_name: string | null; format: string; is_default: boolean };
type Client = Record<ClientField, string> & { id: string; contract: string };
type Item = FormItem;

const CLIENT_KEYS: ClientField[] = ["name", "bin", "address", "iik", "bank_name", "bik", "kbe", "director_name", "director_position", "phone", "email"];

export type EditorDoc = {
  company_id: string;
  doc_type: string;
  template_id: string | null;
  client_id: string | null;
  client: Partial<Record<ClientField, string>> & { name: string; bin: string; address: string };
  save_client: boolean;
  number: string;
  date: string;
  items: Item[];
  fields: Record<string, string>;
  extra: Record<string, string>;
  basis_document_id?: string | null;
  due_date?: string | null;
};

/** Values put into a new document of a type (e.g. «Безналичный расчет», «Самовывоз», АВР date «-»). */
function initialFields(docType: string, current: Record<string, string>): Record<string, string> {
  const s = schemaFor(docType);
  const out = { ...current };
  for (const b of s.blocks) for (const f of b.fields) if (f.initial !== undefined && out[f.key] === undefined) out[f.key] = f.initial;
  if (s.workDateMode && !out.work_date_mode) out.work_date_mode = "dash";
  return out;
}

/** Entered data that the selected type does not show (kept in the form, not saved with this type). */
function hiddenData(d: EditorDoc, toType: string): string[] {
  const s = schemaFor(toType);
  const keys = new Set([...fieldKeys(s), "title", ...(s.workDateMode ? ["work_date_mode", "work_date"] : [])]);
  const out: string[] = [];
  const from = schemaFor(d.doc_type);
  for (const b of from.blocks) for (const f of b.fields) if (!keys.has(f.key) && (d.fields[f.key] || "").trim() && d.fields[f.key] !== f.initial) out.push(f.label);
  const cols = new Set(s.itemColumns.map((c) => c.key));
  for (const c of from.itemColumns) if (c.kind !== "computed" && !cols.has(c.key) && d.items.some((it) => (it[c.key] || "").trim() && !(c.key === "qty_requested" && it[c.key] === it.quantity))) out.push(`колонка «${c.label}»`);
  for (const k of from.clientFields) if (!s.clientFields.includes(k) && (d.client[k] || "").trim()) out.push(`${from.clientRole.toLowerCase()}: ${CLIENT_FIELD_LABELS[k]}`);
  return out;
}

export function DocumentEditor({ mode, docId, initial }: { mode: "new" | "draft" | "revise"; docId?: string; initial?: Partial<EditorDoc> }) {
  const router = useRouter();
  const toast = useToast();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [d, setD] = useState<EditorDoc>(() => {
    const type = initial?.doc_type || "invoice";
    const base: EditorDoc = {
      company_id: "",
      doc_type: type,
      template_id: null,
      client_id: null,
      client: { name: "", bin: "", address: "" },
      save_client: true,
      number: "",
      date: todayAlmaty(),
      items: [emptyItem(type)],
      fields: {},
      extra: {},
      ...initial,
    };
    base.items = (base.items || []).map((it) => ({ ...it })) as Item[];
    if (!base.items.length) base.items = [emptyItem(type)];
    base.fields = mode === "new" ? initialFields(type, base.fields || {}) : { ...(base.fields || {}) };
    return base;
  });
  const schema = schemaFor(d.doc_type);
  const [nextNumber, setNextNumber] = useState("");
  const [target, setTarget] = useState<{ ok: boolean; path?: string; fileBase?: string; create?: string | null; note?: string; reason?: string } | null>(null);
  const [busy, setBusy] = useState<"" | "draft" | "generate" | "preview" | "check">("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [clientQuery, setClientQuery] = useState("");
  const [check, setCheck] = useState<(CheckResult & { at: string }) | null>(null);
  const [ackWarnings, setAckWarnings] = useState(false);
  const [typeSwitch, setTypeSwitch] = useState<{ to: string; hidden: string[] } | null>(null);
  const firstRender = useRef(true);

  const set = <K extends keyof EditorDoc>(k: K, v: EditorDoc[K]) => setD((x) => ({ ...x, [k]: v }));
  const setField = (k: string, v: string) => setD((x) => ({ ...x, fields: { ...x.fields, [k]: v } }));
  const setClient = (k: ClientField, v: string) => setD((x) => ({ ...x, client: { ...x.client, [k]: v } }));

  useEffect(() => {
    apiFetch<Company[]>("/api/companies").then((cs) => {
      setCompanies(cs);
      setD((x) => (x.company_id || cs.length !== 1 ? x : { ...x, company_id: cs[0].id }));
    });
    apiFetch<Client[]>("/api/clients").then(setClients);
  }, []);

  // templates of the selected company + type only (company-bound first, then shared)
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

  // any change invalidates the last check
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setCheck(null);
    setAckWarnings(false);
  }, [d]);

  const company = companies.find((c) => c.id === d.company_id);
  const calc = calcItems(d.doc_type, d.items, company, d.fields);
  const filteredClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return clients.slice(0, 8);
    return clients.filter((c) => c.name.toLowerCase().includes(q) || (c.bin || "").includes(q)).slice(0, 8);
  }, [clients, clientQuery]);
  const parties = useMemo(
    () => ({
      companies: companies.map((c): Party => ({ id: c.id, name: c.short_name, full_name: c.full_name, bin: c.bin, legal_address: c.legal_address })),
      clients: clients.map((c): Party => ({ id: c.id, name: c.name, bin: c.bin, address: c.address })),
    }),
    [companies, clients],
  );

  /** What is sent: rows that have content; only the fields of the selected type. */
  const payload = () => {
    const keys = new Set([...fieldKeys(schema), "title", ...(schema.workDateMode ? ["work_date_mode", "work_date"] : [])]);
    const cols = new Set(["name", "unit", "quantity", "unit_price", ...schema.itemColumns.filter((c) => c.kind !== "computed").map((c) => c.key)]);
    const fields = Object.fromEntries(Object.entries(d.fields).filter(([k, v]) => keys.has(k) && v !== undefined));
    const items = d.items
      .filter((i) => i.name.trim() || (i.unit_price || "").trim())
      .map((it) => Object.fromEntries(Object.entries(it).filter(([k]) => cols.has(k)).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])));
    const clientKeys = new Set<string>(["name", "bin", "address", ...schema.clientFields]);
    const client = Object.fromEntries(Object.entries(d.client).filter(([k]) => clientKeys.has(k)));
    return { ...d, client, items, fields };
  };

  function localCheck(forGenerate: boolean): string[] {
    const e: string[] = [];
    if (!d.company_id) e.push("Выберите компанию");
    if (forGenerate && !d.template_id) e.push("Выберите шаблон (загрузите его в разделе «Шаблоны»)");
    if (forGenerate || d.client.bin) {
      const p = payload();
      const r = checkDocument({ doc_type: d.doc_type, date: d.date, client: p.client, company: null, items: p.items as Record<string, string>[], fields: p.fields }, { forGenerate });
      e.push(...r.errors);
    }
    return [...new Set(e)];
  }

  /** Server check on the real template: errors block, warnings are shown once before generation. */
  async function runCheck(): Promise<CheckResult | null> {
    const local = localCheck(true);
    if (local.length) {
      setCheck({ errors: local, warnings: [], at: new Date().toISOString() });
      return { errors: local, warnings: [] };
    }
    setBusy("check");
    try {
      const r = await apiFetch<CheckResult>("/api/documents/check", { method: "POST", json: payload() });
      setCheck({ ...r, at: new Date().toISOString() });
      return r;
    } catch (e) {
      toast.err(e);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function saveDraft(): Promise<string | null> {
    const e = localCheck(false);
    if (e.length) {
      setCheck({ errors: e, warnings: [], at: new Date().toISOString() });
      return null;
    }
    setBusy("draft");
    try {
      if (mode === "new" && !docId) {
        const r = await apiFetch<{ id: string }>("/api/documents", { method: "POST", json: payload() });
        return r.id;
      }
      await apiFetch(`/api/documents/${docId}`, { method: "PUT", json: payload() });
      return docId!;
    } catch (err) {
      toast.err(err);
      return null;
    } finally {
      setBusy("");
    }
  }

  /** Second short request: save to Google Drive and the registry. */
  async function pushToDrive(id: string): Promise<string> {
    try {
      const r = await apiFetch<{ status: string; error?: string }>(`/api/documents/${id}/drive`, { method: "POST" });
      if (r.status === "synced") return ", сохранён в Google Drive";
      if (r.status === "conflict") return ", в Drive сохранён отдельным файлом (оригинал был изменён)";
      if (r.status === "pending") return ". Google Drive не подключён — отправите позже";
      return r.error ? `. Drive: ${r.error}` : "";
    } catch (e) {
      return `. Drive: ${(e as Error).message}`;
    }
  }

  async function generate() {
    if (mode === "revise" && !reason.trim()) {
      setCheck({ errors: ["Укажите причину изменения — будет создана новая версия"], warnings: [], at: new Date().toISOString() });
      return;
    }
    const r = check && !check.errors.length ? check : await runCheck();
    if (!r || r.errors.length) return;
    if (r.warnings.length && !ackWarnings) {
      setAckWarnings(true);
      toast.info("Есть предупреждения — проверьте их справа и нажмите кнопку ещё раз");
      return;
    }
    if (mode === "revise") {
      setBusy("generate");
      try {
        const rv = await apiFetch<{ version: number; pdf: { ok: boolean; error?: string } }>(`/api/documents/${docId}/revise?drive=0`, { method: "POST", json: { data: payload(), reason } });
        const drive = rv.pdf?.ok ? await pushToDrive(docId!) : `. PDF: ${rv.pdf?.error}`;
        toast.ok(`Сохранена версия ${rv.version}${drive}`);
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
      const fr = await apiFetch<{ number: string; pdf: { ok: boolean; error?: string } }>(`/api/documents/${id}/finalize?drive=0`, { method: "POST" });
      const drive = fr.pdf?.ok ? await pushToDrive(id) : `. PDF пока не создан: ${fr.pdf?.error}`;
      toast.ok(`Документ №${fr.number} сформирован${drive}`);
      router.push(`/documents/${id}`);
    } catch (e) {
      toast.err(e);
      if (mode === "new") router.replace(`/documents/${id}/edit`);
    } finally {
      setBusy("");
    }
  }

  async function preview() {
    const r = await runCheck();
    if (!r || r.errors.length) return;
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
    setD((x) => ({
      ...x,
      client_id: c.id,
      client: Object.fromEntries(CLIENT_KEYS.map((k) => [k, c[k] || ""])) as EditorDoc["client"],
      fields: { ...x.fields, contract: c.contract || x.fields.contract || "" },
    }));
    setClientQuery("");
  };

  /** Switching the type rebuilds the form; data the new type does not show is kept in the form (not lost). */
  function changeType(to: string, confirmed = false) {
    if (to === d.doc_type) return;
    const hidden = hiddenData(d, to);
    if (hidden.length && !confirmed) return setTypeSwitch({ to, hidden });
    setTypeSwitch(null);
    setD((x) => {
      // new columns of the target type start from the row's own data (e.g. «подлежит отпуску» = its quantity once)
      const items = x.items.map((it) => ({ ...emptyItem(to), ...(it.qty_requested === undefined ? { qty_requested: it.quantity } : {}), ...it }));
      return { ...x, doc_type: to, template_id: null, items, fields: initialFields(to, x.fields) };
    });
  }

  const sectionNo = (n: number, t: string) => (
    <span className="flex items-center gap-2">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{n}</span>
      {t}
    </span>
  );
  let no = 1;
  const otherTypes = DOC_TYPES.filter((t) => !(MAIN_DOC_TYPES as readonly string[]).includes(t.id));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <Card title={sectionNo(no++, "Документ")}>
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Тип документа">
              {MAIN_DOC_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={d.doc_type === t}
                  disabled={mode === "revise"}
                  onClick={() => changeType(t)}
                  className={cx(
                    "rounded-md border px-3 py-1.5 text-sm",
                    d.doc_type === t ? "border-accent bg-accent-soft font-medium text-accent" : "border-line hover:bg-surface",
                    mode === "revise" && d.doc_type !== t && "opacity-40",
                  )}
                >
                  {docTypeLabel(t)}
                </button>
              ))}
              <Select className="w-auto" value={(MAIN_DOC_TYPES as readonly string[]).includes(d.doc_type) ? "" : d.doc_type} disabled={mode === "revise"} onChange={(e) => e.target.value && changeType(e.target.value)}>
                <option value="">Другой…</option>
                {otherTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>
            {typeSwitch && (
              <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <div>
                  В форме «{docTypeLabel(typeSwitch.to)}» нет полей: <b>{typeSwitch.hidden.join(", ")}</b>. Они будут скрыты и не сохранятся с этим типом; если вернуть тип обратно, данные появятся снова.
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" onClick={() => changeType(typeSwitch.to, true)}>
                    Перейти к «{docTypeLabel(typeSwitch.to)}»
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setTypeSwitch(null)}>
                    Остаться
                  </Button>
                </div>
              </div>
            )}
            <div className="text-xs text-muted">
              {schema.title}
              {schema.form ? ` · форма ${schema.form}` : ""}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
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
              <Field
                label="Шаблон"
                hint={
                  !templates.length && d.company_id ? (
                    <Link className="text-accent" href={`/templates?type=${d.doc_type}`}>
                      Нет шаблонов «{docTypeLabel(d.doc_type)}» — загрузите в разделе «Шаблоны»
                    </Link>
                  ) : undefined
                }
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
              <Field label={d.doc_type === "esf" ? "Дата выписки" : "Дата составления"}>
                <Input type="date" value={d.date} onChange={(e) => set("date", e.target.value)} />
              </Field>
            </div>
          </div>
        </Card>

        {schema.blocks
          .filter((b) => b.id === "main")
          .map((b) => (
            <Card key={b.id} title={sectionNo(no++, b.title)}>
              <FieldBlock block={b} fields={d.fields} setField={setField} company={company} client={d.client} parties={parties} />
            </Card>
          ))}

        <Card title={sectionNo(no++, `${schema.companyRole} — ваша компания`)}>
          <CompanyRoleCard schema={schema} company={company} />
        </Card>

        <Card title={sectionNo(no++, schema.clientRole)}>
          <div className="space-y-3 p-4">
            <div className="relative">
              <Input placeholder="Найти в справочнике по названию или БИН…" value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} />
              {clientQuery && (
                <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-line bg-white shadow-lg">
                  {filteredClients.length ? (
                    filteredClients.map((c) => (
                      <button key={c.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-surface" onClick={() => pickClient(c)}>
                        {c.name} <span className="text-muted">{c.bin}</span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-sm text-muted">Не найдено — заполните данные ниже, контрагент сохранится в справочник</div>
                  )}
                </div>
              )}
            </div>
            {d.client_id && (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Badge color="blue">Из справочника</Badge>
                <span>Изменения ниже действуют только в этом документе.</span>
                <button type="button" className="hover:text-ink" onClick={() => setD((x) => ({ ...x, client_id: null }))}>
                  отвязать
                </button>
              </div>
            )}
            <ClientFields schema={schema} client={d.client} setClient={setClient} />
            {!d.client_id && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={d.save_client} onChange={(e) => set("save_client", e.target.checked)} /> Сохранить в справочник
              </label>
            )}
          </div>
        </Card>

        <Card
          title={sectionNo(no++, d.doc_type === "avr" ? "Выполненные работы" : d.doc_type === "waybill" ? "Товарные позиции" : "Позиции")}
          actions={
            schema.workDateMode ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="hidden text-muted sm:inline">Дата выполнения, если в строке пусто:</span>
                <Select className="h-8 w-40" value={d.fields.work_date_mode || "dash"} onChange={(e) => setField("work_date_mode", e.target.value)}>
                  <option value="dash">Прочерк «-»</option>
                  <option value="manual">Одна дата для всех</option>
                  <option value="current">Дата составления</option>
                </Select>
                {d.fields.work_date_mode === "manual" && <Input type="date" className="h-8 w-36" value={d.fields.work_date || ""} onChange={(e) => setField("work_date", e.target.value)} />}
              </div>
            ) : undefined
          }
        >
          <ItemsTable docType={d.doc_type} items={d.items} onChange={(items) => set("items", items)} company={company} fields={d.fields} />
        </Card>

        {schema.blocks
          .filter((b) => b.id !== "main")
          .map((b) => (
            <Card key={b.id} title={sectionNo(no++, b.title)}>
              <FieldBlock block={b} fields={d.fields} setField={setField} company={company} client={d.client} parties={parties} />
            </Card>
          ))}
      </div>

      <aside className="space-y-3 lg:sticky lg:top-6 lg:self-start">
        <Card title="Проверка и генерация">
          <div className="space-y-3 p-4 text-sm">
            <div className="space-y-1">
              <Row k="Документ" v={`${docTypeLabel(d.doc_type)} №${d.number || nextNumber || "…"}`} />
              <Row k="Компания" v={company?.short_name || "—"} />
              <Row k={schema.clientRole} v={d.client.name || "—"} />
              {calc && Number(calc.vat) > 0 && <Row k="НДС" v={fmtMoney(calc.vat)} />}
              <Row k="Сумма" v={<b>{calc ? fmtMoney(calc.total) : "—"}</b>} />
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
                    <div className="break-words">
                      📁 {target.path}
                      {target.create ? (
                        <>
                          {" "}
                          / <b className="text-ink">{target.create}</b> (будет создана)
                        </>
                      ) : null}
                    </div>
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
            {check && check.errors.length > 0 && (
              <ul className="list-disc space-y-0.5 rounded-md bg-red-50 py-2 pl-6 pr-2 text-xs text-red-700">
                {check.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
            {check && check.warnings.length > 0 && (
              <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">
                <div className="mb-1 font-medium">Предупреждения</div>
                <ul className="list-disc space-y-0.5 pl-4">
                  {check.warnings.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
            {check && !check.errors.length && !check.warnings.length && <div className="rounded-md bg-green-50 p-2 text-xs text-green-800">Проверка пройдена: реквизиты, расчёты, даты и размещение текста в шаблоне в порядке.</div>}
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={generate} loading={busy === "generate"} disabled={Boolean(busy)}>
                {ackWarnings && check?.warnings.length ? "Сформировать, несмотря на предупреждения" : mode === "revise" ? "Сохранить новую версию" : "Сформировать документ"}
              </Button>
              <Button onClick={preview} loading={busy === "preview" || busy === "check"} disabled={Boolean(busy)}>
                Проверить и показать PDF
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
            <p className="text-xs text-muted">Предпросмотр строится тем же генератором и с теми же настройками PDF, что и итоговый документ.</p>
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
          <div className="flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-3 text-sm shadow">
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
