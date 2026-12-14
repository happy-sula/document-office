"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fmtMoney } from "@/lib/client";
import { Badge, Button, Card, Chips, Empty, Field, Input, Modal, PageHeader, Spinner, Textarea, confirmAction, useToast } from "@/components/ui";
import { COUNTERPARTY_ROLE_LABELS } from "@/lib/doctypes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { id: string; roles?: string[]; [k: string]: any };
const FIELDS: [string, string][] = [
  ["name", "Наименование"],
  ["bin", "ИИН/БИН"],
  ["address", "Адрес"],
  ["phone", "Телефон"],
  ["email", "Email"],
  ["bank_name", "Банк"],
  ["bik", "БИК"],
  ["iik", "ИИК"],
  ["director_name", "Руководитель"],
  ["director_position", "Должность"],
  ["contact_person", "Контактное лицо"],
  ["contract", "Договор по умолчанию"],
];

export default function ClientsPage() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [archived, setArchived] = useState(false);
  const [list, setList] = useState<Client[] | null>(null);
  const [edit, setEdit] = useState<Partial<Client> | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => apiFetch<Client[]>(`/api/clients?q=${encodeURIComponent(q)}&role=${role}${archived ? "&archived=1" : ""}`).then(setList), [q, role, archived]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function save() {
    if (!edit) return;
    setSaving(true);
    try {
      const body = Object.fromEntries([...FIELDS.map(([k]) => [k, edit[k] || ""]), ["notes", edit.notes || ""], ["legal_form", edit.legal_form || ""], ["roles", edit.roles?.length ? edit.roles : ["client"]]]);
      if (edit.id) await apiFetch(`/api/clients/${edit.id}`, { method: "PUT", json: body });
      else await apiFetch("/api/clients", { method: "POST", json: body });
      toast.ok("Клиент сохранён");
      setEdit(null);
      load();
    } catch (e) {
      toast.err(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="Контрагенты" subtitle="Клиенты, подрядчики и поставщики — реквизиты подставляются в документы" actions={<Button variant="primary" onClick={() => setEdit({ roles: ["client"] })}>+ Контрагент</Button>} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input className="max-w-md" placeholder="Поиск по названию или БИН" value={q} onChange={(e) => setQ(e.target.value)} />
        <Chips items={[{ id: "", label: "Все" }, ...Object.entries(COUNTERPARTY_ROLE_LABELS).map(([id, label]) => ({ id, label }))]} value={role} onChange={setRole} />
        <label className="flex items-center gap-1.5 text-sm text-muted">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Архив
        </label>
      </div>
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
                  <th className="hidden px-3 py-2 md:table-cell">Роли</th>
                  <th className="px-3 py-2 text-right">Документов</th>
                  <th className="hidden px-3 py-2 text-right sm:table-cell">Выставлено</th>
                  <th className="hidden px-3 py-2 text-right lg:table-cell">Оплачено</th>
                  <th className="px-3 py-2 text-right">Долг</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className="border-t border-line hover:bg-surface/60">
                    <td className="px-3 py-2 font-medium">
                      <Link className="hover:text-accent" href={`/clients/${c.id}`}>
                        {String(c.name)}
                      </Link>
                    </td>
                    <td className="px-3 py-2 tabular">{c.bin || "—"}</td>
                    <td className="hidden px-3 py-2 md:table-cell">
                      <span className="flex gap-1">
                        {(c.roles || []).map((r) => (
                          <Badge key={r} color={r === "client" ? "blue" : "slate"}>
                            {COUNTERPARTY_ROLE_LABELS[r]}
                          </Badge>
                        ))}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Link className="text-accent" href={`/documents?q=${encodeURIComponent(c.name || "")}`}>
                        {c.documents_count}
                      </Link>
                    </td>
                    <td className="hidden px-3 py-2 text-right tabular sm:table-cell">{fmtMoney(String(c.invoiced_total || 0))}</td>
                    <td className="hidden px-3 py-2 text-right tabular lg:table-cell">{fmtMoney(String(c.paid_total || 0))}</td>
                    <td className={"px-3 py-2 text-right tabular " + (Number(c.debt_total) > 0 ? "text-red-700" : "")}>{fmtMoney(String(c.debt_total || 0))}</td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setEdit(c)}>
                        Изменить
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? "Клиент" : "Новый клиент"}>
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map(([k, label]) => (
              <Field key={k} label={label} className={k === "name" || k === "address" ? "sm:col-span-2" : ""}>
                <Input value={edit[k] || ""} onChange={(e) => setEdit({ ...edit, [k]: k === "bin" ? e.target.value.replace(/\D/g, "").slice(0, 12) : e.target.value })} />
              </Field>
            ))}
            <Field label="Роли" className="sm:col-span-2">
              <span className="flex flex-wrap gap-3 text-sm">
                {Object.entries(COUNTERPARTY_ROLE_LABELS).map(([k, label]) => (
                  <label key={k} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={(edit.roles || []).includes(k)}
                      onChange={(e) => setEdit({ ...edit, roles: e.target.checked ? [...(edit.roles || []), k] : (edit.roles || []).filter((x) => x !== k) })}
                    />
                    {label}
                  </label>
                ))}
              </span>
            </Field>
            <Field label="Заметки" className="sm:col-span-2">
              <Textarea value={edit.notes || ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Field>
            <div className="flex justify-between gap-2 sm:col-span-2">
              {edit.id ? (
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (!confirmAction("Удалить контрагента? Если он используется в документах или заказах, удаление будет запрещено — тогда отправьте его в архив.")) return;
                    try {
                      await apiFetch(`/api/clients/${edit.id}`, { method: "DELETE" });
                      setEdit(null);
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
              <Button variant="primary" onClick={save} loading={saving}>
                Сохранить
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
