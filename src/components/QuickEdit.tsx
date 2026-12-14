"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch, fmtMoney } from "@/lib/client";
import { Button, Card, Field, Input, Modal, Textarea, confirmAction, cx, useToast } from "./ui";

type Item = { name: string; unit: string; quantity: string; unit_price: string; code?: string; work_date?: string };
type Client = { name: string; bin: string; address: string; [k: string]: string | undefined };
export type EditPayload = {
  company_id: string;
  doc_type: string;
  template_id: string | null;
  client_id: string | null;
  client: Client;
  save_client: boolean;
  number: string;
  date: string;
  items: Item[];
  fields: Record<string, string | undefined>;
  extra: Record<string, string>;
  basis_document_id: string | null;
  due_date: string | null;
};

export type QuickDoc = {
  id: string;
  status: string;
  source: string;
  doc_type: string;
  number: string;
  doc_date: string;
  title: string;
  note?: string;
  company_id: string;
  template_id: string | null;
  client_id: string | null;
  basis_document_id: string | null;
  due_date?: string | null;
  pending_changes?: EditPayload | null;
  pending_at?: string | null;
  data: { client?: Client; items?: Item[]; fields?: Record<string, string>; extra?: Record<string, string>; number_requested?: string };
};

const num = (v: string) => Number(String(v || "").replace(/\s/g, "").replace(",", ".")) || 0;
const lineSum = (it: Item) => Math.round(num(it.quantity) * num(it.unit_price) * 100) / 100;

/** The current content of the document as the editor payload (saved pending changes win). */
export function basePayload(doc: QuickDoc): EditPayload {
  if (doc.pending_changes) return JSON.parse(JSON.stringify(doc.pending_changes));
  return {
    company_id: doc.company_id,
    doc_type: doc.doc_type,
    template_id: doc.template_id,
    client_id: doc.client_id,
    client: { name: "", bin: "", address: "", ...(doc.data.client || {}) },
    save_client: false,
    number: doc.status === "draft" ? doc.data.number_requested || "" : doc.number,
    date: doc.doc_date,
    items: (doc.data.items || []).map((it) => ({ ...it })),
    fields: { ...(doc.data.fields || {}) },
    extra: { ...(doc.data.extra || {}) },
    basis_document_id: doc.basis_document_id,
    due_date: doc.due_date || null,
  };
}

/** Title + comment: renaming never changes the number, requisites or the PDF. */
export function MetaCard({ doc, canEdit, onChange }: { doc: QuickDoc; canEdit: boolean; onChange: () => void }) {
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [note, setNote] = useState(doc.note || "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!edit) {
      setTitle(doc.title);
      setNote(doc.note || "");
    }
  }, [doc.title, doc.note, edit]);
  const dirty = title !== doc.title || note !== (doc.note || "");
  async function save() {
    setBusy(true);
    try {
      await apiFetch(`/api/documents/${doc.id}/meta`, { method: "PATCH", json: { title, note } });
      toast.ok("Сохранено. Номер, реквизиты и PDF не изменились.");
      setEdit(false);
      onChange();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title="Название и комментарий"
      actions={
        canEdit && !edit ? (
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>
            Редактировать
          </Button>
        ) : null
      }
    >
      {!edit ? (
        <div className="space-y-1 p-4 text-sm">
          <div className="font-medium break-words">{doc.title || "—"}</div>
          <div className={cx("whitespace-pre-wrap break-words", doc.note ? "" : "text-muted")}>{doc.note || "Комментария нет"}</div>
        </div>
      ) : (
        <div className="space-y-3 p-4">
          <Field label="Название документа" hint="Видно в списках. Номер и реквизиты не меняются.">
            <Input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Комментарий" hint="Внутренняя заметка, в документ не печатается">
            <Textarea value={note} maxLength={5000} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                if (dirty && !confirmAction("Отменить несохранённые изменения?")) return;
                setEdit(false);
              }}
            >
              Отменить изменения
            </Button>
            <Button variant="primary" disabled={!dirty || !title.trim()} loading={busy} onClick={save}>
              Сохранить
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/**
 * Quick edit of the document content. A draft is simply saved. A final document is never changed by
 * "Сохранить": the edits are kept aside until "Сформировать новую версию PDF" creates a new version.
 */
export function QuickEdit({ doc, canEdit, onChange }: { doc: QuickDoc; canEdit: boolean; onChange: () => void }) {
  const toast = useToast();
  const isDraft = doc.status === "draft";
  const editable = canEdit && doc.source === "site" && doc.status !== "cancelled";
  const base = useMemo(() => basePayload(doc), [doc]);
  const [edit, setEdit] = useState(false);
  const [p, setP] = useState<EditPayload>(base);
  const [busy, setBusy] = useState("");
  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (!edit) setP(base);
  }, [base, edit]);
  const dirty = JSON.stringify(p) !== JSON.stringify(base);
  const total = p.items.reduce((a, it) => a + lineSum(it), 0);
  const hasPending = Boolean(doc.pending_changes);

  if (doc.source !== "site") return null;

  const setClient = (k: string, v: string) => setP((x) => ({ ...x, client: { ...x.client, [k]: v } }));
  const setField = (k: string, v: string) => setP((x) => ({ ...x, fields: { ...x.fields, [k]: v } }));
  const setItem = (i: number, k: keyof Item, v: string) => setP((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));

  function check(): string | null {
    if (!p.date) return "Укажите дату";
    if (p.client.bin && !/^\d{12}$/.test(p.client.bin)) return "ИИН/БИН — 12 цифр";
    if (!p.items.length) return "Добавьте хотя бы одну позицию";
    for (const [i, it] of p.items.entries()) {
      if (!it.name.trim()) return `Позиция ${i + 1}: укажите наименование`;
      if (!(num(it.quantity) > 0)) return `Позиция ${i + 1}: количество должно быть больше 0`;
      if (num(it.unit_price) < 0 || String(it.unit_price).trim() === "") return `Позиция ${i + 1}: укажите цену`;
    }
    return null;
  }
  const clean = (x: EditPayload): EditPayload => ({
    ...x,
    items: x.items.map((it) => ({ ...it, quantity: String(num(it.quantity)), unit_price: String(num(it.unit_price)) })),
  });

  async function save() {
    const e = check();
    if (e) return toast.err(e);
    setBusy("save");
    try {
      if (isDraft) {
        await apiFetch(`/api/documents/${doc.id}`, { method: "PUT", json: clean(p) });
        toast.ok("Черновик сохранён");
      } else {
        await apiFetch(`/api/documents/${doc.id}/pending`, { method: "PUT", json: clean(p) });
        toast.ok("Изменения сохранены. Документ и PDF пока прежние — нажмите «Сформировать новую версию PDF».");
      }
      setEdit(false);
      onChange();
    } catch (err) {
      toast.err(err);
    } finally {
      setBusy("");
    }
  }

  async function discardSaved() {
    if (!confirmAction("Удалить сохранённые изменения? Документ останется как есть.")) return;
    setBusy("discard");
    try {
      await apiFetch(`/api/documents/${doc.id}/pending`, { method: "DELETE" });
      toast.ok("Изменения отменены");
      setEdit(false);
      onChange();
    } catch (err) {
      toast.err(err);
    } finally {
      setBusy("");
    }
  }

  async function generate() {
    if (!reason.trim()) return toast.err("Укажите причину изменения");
    setBusy("generate");
    try {
      const r = await apiFetch<{ version: number; pdf: { ok: boolean; error?: string } }>(`/api/documents/${doc.id}/revise?drive=0`, {
        method: "POST",
        json: { data: doc.pending_changes, reason },
      });
      let drive = "";
      if (r.pdf?.ok) {
        try {
          const d = await apiFetch<{ status: string; error?: string }>(`/api/documents/${doc.id}/drive`, { method: "POST" });
          drive = d.status === "synced" ? ", сохранена в Google Drive" : d.status === "conflict" ? ", в Drive сохранена отдельным файлом" : d.error ? `. Drive: ${d.error}` : "";
        } catch (e) {
          drive = `. Drive: ${(e as Error).message}`;
        }
      } else drive = `. PDF: ${r.pdf?.error || "не создан"}`;
      toast.ok(`Создана версия ${r.version}${drive}`);
      setAskReason(false);
      setReason("");
      onChange();
    } catch (err) {
      toast.err(err);
    } finally {
      setBusy("");
    }
  }

  return (
    <Card
      title={isDraft ? "Черновик — содержание" : "Содержание документа"}
      actions={
        editable && !edit ? (
          <Button size="sm" variant="primary" onClick={() => setEdit(true)}>
            Редактировать
          </Button>
        ) : null
      }
    >
      {hasPending && !edit && (
        <div className="m-4 mb-0 space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <div>
            <b>Есть сохранённые изменения, которые ещё не попали в документ и PDF.</b> Действующая версия не изменена.
          </div>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => setAskReason(true)}>
                Сформировать новую версию PDF
              </Button>
              <Button size="sm" onClick={() => setEdit(true)}>
                Продолжить редактирование
              </Button>
              <Button size="sm" variant="ghost" loading={busy === "discard"} onClick={discardSaved}>
                Отменить изменения
              </Button>
            </div>
          )}
        </div>
      )}
      {!edit ? (
        <div className="p-4 text-sm">
          {!isDraft && <p className="mb-2 text-xs text-muted">Готовый документ. Изменения сохраняются отдельно и применяются только новой версией PDF — старые версии остаются в истории.</p>}
          <Preview p={hasPending ? base : basePayload({ ...doc, pending_changes: null })} />
        </div>
      ) : (
        <div className="space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Заказчик">
              <Input value={p.client.name} onChange={(e) => setClient("name", e.target.value)} />
            </Field>
            <Field label="ИИН/БИН">
              <Input value={p.client.bin} inputMode="numeric" maxLength={12} onChange={(e) => setClient("bin", e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field label="Адрес заказчика" className="sm:col-span-2">
              <Input value={p.client.address} onChange={(e) => setClient("address", e.target.value)} />
            </Field>
            <Field label="Договор" hint="Пусто — «Без договора»">
              <Input value={p.fields.contract || ""} onChange={(e) => setField("contract", e.target.value)} />
            </Field>
            <Field label="Дата документа" hint={isDraft ? undefined : "Номер не меняется"}>
              <Input type="date" value={p.date} onChange={(e) => setP((x) => ({ ...x, date: e.target.value }))} />
            </Field>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1 pr-2">Наименование</th>
                  <th className="w-20 py-1 pr-2">Кол-во</th>
                  <th className="w-20 py-1 pr-2">Ед.</th>
                  <th className="w-28 py-1 pr-2">Цена</th>
                  <th className="w-28 py-1 pr-2 text-right">Сумма</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {p.items.map((it, i) => (
                  <tr key={i} className="align-top">
                    <td className="py-1 pr-2">
                      <Textarea rows={1} value={it.name} onChange={(e) => setItem(i, "name", e.target.value)} className="min-h-9" />
                    </td>
                    <td className="py-1 pr-2">
                      <Input value={it.quantity} inputMode="decimal" onChange={(e) => setItem(i, "quantity", e.target.value)} />
                    </td>
                    <td className="py-1 pr-2">
                      <Input value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} />
                    </td>
                    <td className="py-1 pr-2">
                      <Input value={it.unit_price} inputMode="decimal" onChange={(e) => setItem(i, "unit_price", e.target.value)} />
                    </td>
                    <td className="py-2 pr-2 text-right tabular">{fmtMoney(lineSum(it), false)}</td>
                    <td className="py-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Удалить позицию"
                        disabled={p.items.length <= 1}
                        onClick={() => setP((x) => ({ ...x, items: x.items.filter((_, j) => j !== i) }))}
                      >
                        ✕
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-sm">
            <Button size="sm" onClick={() => setP((x) => ({ ...x, items: [...x.items, { name: "", unit: "шт", quantity: "1", unit_price: "" }] }))}>
              + Позиция
            </Button>
            <span>
              Итого: <b className="tabular">{fmtMoney(total)}</b>
            </span>
          </div>
          <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-line bg-white pt-3">
            <Button
              variant="ghost"
              onClick={() => {
                if (dirty && !confirmAction("Отменить несохранённые изменения?")) return;
                setP(base);
                setEdit(false);
              }}
            >
              Отменить изменения
            </Button>
            <Button variant="primary" disabled={!dirty} loading={busy === "save"} onClick={save}>
              Сохранить
            </Button>
          </div>
        </div>
      )}
      <Modal open={askReason} onClose={() => setAskReason(false)} title="Новая версия документа">
        <div className="space-y-3 text-sm">
          <p>Будет создана новая версия с тем же номером и реквизитами вашей компании на дату выдачи. Предыдущая версия и её PDF останутся в истории.</p>
          <Field label="Причина изменения">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Например: исправлен адрес заказчика" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAskReason(false)}>
              Назад
            </Button>
            <Button variant="primary" loading={busy === "generate"} disabled={!reason.trim()} onClick={generate}>
              Сформировать новую версию PDF
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function Preview({ p }: { p: EditPayload }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[140px_minmax(0,1fr)]">
      <dt className="text-muted">Заказчик</dt>
      <dd className="break-words">{p.client.name || "—"}</dd>
      <dt className="text-muted">ИИН/БИН</dt>
      <dd>{p.client.bin || "—"}</dd>
      <dt className="text-muted">Адрес</dt>
      <dd className="break-words">{p.client.address || "—"}</dd>
      <dt className="text-muted">Договор</dt>
      <dd className="break-words">{p.fields.contract || "Без договора"}</dd>
      <dt className="text-muted">Позиций</dt>
      <dd>
        {p.items.length} · {fmtMoney(p.items.reduce((a, it) => a + lineSum(it), 0))}
      </dd>
    </dl>
  );
}
