"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fmtMoney } from "@/lib/client";
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Spinner, Textarea, confirmAction, useToast } from "@/components/ui";
import { RequisitesImport, type ImportResult } from "@/components/RequisitesImport";
import { useMe } from "@/components/Shell";

type Client = Record<string, string | undefined> & { id: string };
const FIELDS: [string, string][] = [
  ["name", "Наименование"],
  ["legal_form", "Форма (ТОО, ИП…)"],
  ["bin", "ИИН/БИН"],
  ["kbe", "КБе"],
  ["address", "Юридический адрес"],
  ["actual_address", "Фактический адрес"],
  ["phone", "Телефон"],
  ["email", "Email"],
  ["bank_name", "Банк"],
  ["bik", "БИК"],
  ["iik", "ИИК"],
  ["director_name", "Руководитель"],
  ["director_position", "Должность"],
  ["contract", "Договор по умолчанию"],
];

export default function ClientsPage() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [list, setList] = useState<Client[] | null>(null);
  const [edit, setEdit] = useState<Partial<Client> | null>(null);
  const [saving, setSaving] = useState(false);
  const [original, setOriginal] = useState<Partial<Client> | null>(null);
  const [imported, setImported] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [dup, setDup] = useState<{ existing: Client; values: ImportResult } | null>(null);
  const me = useMe();
  const canEdit = Boolean(me?.caps?.["clients.edit"]);
  const openEdit = (c: Partial<Client> | null) => {
    setEdit(c);
    setOriginal(c);
    setImported(new Set());
  };
  const dirty = Boolean(edit && original && JSON.stringify(edit) !== JSON.stringify(original));
  const closeEdit = () => {
    if (dirty && !confirmAction("Закрыть без сохранения? Несохранённые изменения пропадут.")) return;
    openEdit(null);
  };

  /** Imported values go into the form (non-empty ones replace the current), nothing is saved yet. */
  function mergeImport(base: Partial<Client>, r: ImportResult): Partial<Client> {
    const v = r.values;
    const map: Record<string, string> = {
      name: v.name, legal_form: v.legal_form, bin: v.bin, kbe: v.kbe, address: v.legal_address || v.actual_address, actual_address: v.legal_address ? v.actual_address : "",
      phone: v.phone, email: v.email, bank_name: v.bank_name, bik: v.bik, iik: v.iik, director_name: v.director_name, director_position: v.director_position,
    };
    const next: Partial<Client> = { ...base };
    const changed = new Set<string>();
    for (const [k, val] of Object.entries(map)) if (val && val !== (base[k] || "")) { next[k] = val; changed.add(k); }
    if (r.extra.length) {
      next.notes = [base.notes, r.extra.join("\n")].filter(Boolean).join("\n");
      changed.add("notes");
    }
    setImported(changed);
    return next;
  }

  async function applyImport(r: ImportResult) {
    setImportOpen(false);
    const bin = r.values.bin;
    if (bin) {
      const found = await apiFetch<Client[]>(`/api/requisites/match?bin=${bin}`).catch(() => []);
      const other = found.find((c) => c.id !== edit?.id);
      if (other) {
        setDup({ existing: other, values: r });
        return;
      }
    }
    const base = edit || {};
    if (!edit) setOriginal({});
    setEdit(mergeImport(base, r));
  }
  const load = useCallback(() => apiFetch<Client[]>(`/api/clients?q=${encodeURIComponent(q)}`).then(setList), [q]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function save() {
    if (!edit) return;
    setSaving(true);
    try {
      const body = Object.fromEntries([...FIELDS.map(([k]) => [k, edit[k] || ""]), ["notes", edit.notes || ""]]);
      if (edit.id) await apiFetch(`/api/clients/${edit.id}`, { method: "PUT", json: body });
      else await apiFetch("/api/clients", { method: "POST", json: body });
      toast.ok(edit.id ? "Изменения сохранены" : "Клиент добавлен");
      openEdit(null);
      load();
    } catch (e) {
      toast.err(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="Клиенты" subtitle="Справочник заказчиков — подставляется в документы" actions={
          canEdit && (
            <div className="flex gap-2">
              <Button onClick={() => { openEdit(null); setImportOpen(true); }}>Импортировать реквизиты</Button>
              <Button variant="primary" onClick={() => openEdit({})}>+ Клиент</Button>
            </div>
          )
        }
      />
      <Input className="mb-3 max-w-md" placeholder="Поиск по названию или БИН" value={q} onChange={(e) => setQ(e.target.value)} />
      <Card>
        {!list ? (
          <div className="p-6">
            <Spinner />
          </div>
        ) : !list.length ? (
          <Empty title="Клиентов нет">Клиенты добавляются автоматически при создании документов или вручную.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2">Наименование</th>
                  <th className="px-3 py-2">ИИН/БИН</th>
                  <th className="hidden px-3 py-2 md:table-cell">Адрес</th>
                  <th className="px-3 py-2 text-right">Документов</th>
                  <th className="hidden px-3 py-2 text-right sm:table-cell">Выставлено</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className="border-t border-line hover:bg-surface/60">
                    <td className="px-3 py-2 font-medium">{c.name}</td>
                    <td className="px-3 py-2 tabular">{c.bin || "—"}</td>
                    <td className="hidden max-w-xs truncate px-3 py-2 text-muted md:table-cell">{c.address}</td>
                    <td className="px-3 py-2 text-right">
                      <Link className="text-accent" href={`/documents?q=${encodeURIComponent(c.name || "")}`}>
                        {c.documents_count}
                      </Link>
                    </td>
                    <td className="hidden px-3 py-2 text-right tabular sm:table-cell">{fmtMoney(c.invoiced_total || 0)}</td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="ghost" onClick={() => openEdit(c)}>
                        {canEdit ? "Изменить" : "Открыть"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal open={Boolean(edit)} onClose={closeEdit} title={edit?.id ? "Клиент" : "Новый клиент"} wide>
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            {canEdit && (
              <div className="flex items-center justify-between gap-2 sm:col-span-2">
                <span className="text-xs text-muted">{imported.size ? `Из импорта подставлено полей: ${imported.size}. Проверьте и нажмите «Сохранить».` : ""}</span>
                <Button size="sm" onClick={() => setImportOpen(true)}>
                  Импортировать реквизиты
                </Button>
              </div>
            )}
            {FIELDS.map(([k, label]) => (
              <Field
                key={k}
                label={label}
                className={["name", "address", "actual_address"].includes(k) ? "sm:col-span-2" : ""}
                hint={imported.has(k) && original?.[k] ? `было: ${original[k]}` : undefined}
              >
                <Input
                  disabled={!canEdit}
                  className={imported.has(k) ? "ring-2 ring-amber-300" : ""}
                  value={edit[k] || ""}
                  onChange={(e) => setEdit({ ...edit, [k]: k === "bin" ? e.target.value.replace(/\D/g, "").slice(0, 12) : k === "kbe" ? e.target.value.replace(/\D/g, "").slice(0, 2) : e.target.value })}
                />
              </Field>
            ))}
            <Field label="Заметки" className="sm:col-span-2">
              <Textarea disabled={!canEdit} value={edit.notes || ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Field>
            <div className="flex justify-between gap-2 sm:col-span-2">
              {edit.id && canEdit ? (
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (!confirmAction("Удалить клиента?")) return;
                    try {
                      await apiFetch(`/api/clients/${edit.id}`, { method: "DELETE" });
                      openEdit(null);
                      load();
                    } catch (e) {
                      toast.err(e);
                    }
                  }}
                >
                  Удалить
                </Button>
              ) : (
                <span />
              )}
              {canEdit && (
                <span className="flex gap-2">
                  <Button variant="ghost" disabled={!dirty} onClick={() => { setEdit(original); setImported(new Set()); }}>
                    Отменить изменения
                  </Button>
                  <Button variant="primary" onClick={save} loading={saving} disabled={!dirty}>
                    Сохранить
                  </Button>
                </span>
              )}
            </div>
          </div>
        )}
      </Modal>
      <RequisitesImport open={importOpen} onClose={() => setImportOpen(false)} onApply={applyImport} fields={["name", "legal_form", "bin", "legal_address", "actual_address", "director_name", "director_position", "bank_name", "bik", "iik", "kbe", "phone", "email"]} />
      <Modal open={Boolean(dup)} onClose={() => setDup(null)} title="Такой клиент уже есть">
        {dup && (
          <div className="space-y-3 text-sm">
            <p>
              Клиент с ИИН/БИН <b>{dup.existing.bin}</b> уже есть в справочнике: <b>{dup.existing.name}</b>
              {dup.existing.documents_count ? ` (документов: ${dup.existing.documents_count})` : ""}. Чтобы не создавать дубликат, можно обновить его карточку — изменённые поля будут подсвечены, сохраните их сами.
            </p>
            <p className="text-xs text-muted">Уже выписанные документы не изменятся: новые реквизиты попадут только в новые документы.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDup(null)}>
                Отмена
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const ex = dup.existing;
                  setOriginal(ex);
                  setEdit(mergeImport(ex, dup.values));
                  setDup(null);
                }}
              >
                Обновить «{dup.existing.name}» <Badge color="amber">проверить</Badge>
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
