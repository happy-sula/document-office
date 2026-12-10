"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fmtMoney } from "@/lib/client";
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Spinner, Textarea, confirmAction, useToast } from "@/components/ui";

type Client = Record<string, string | undefined> & { id: string };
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
  ["contract", "Договор по умолчанию"],
];

export default function ClientsPage() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [list, setList] = useState<Client[] | null>(null);
  const [edit, setEdit] = useState<Partial<Client> | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => apiFetch<Client[]>(`/api/clients?q=${encodeURIComponent(q)}`).then(setList), [q]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function save() {
    if (!edit) return;
    setSaving(true);
    try {
      const body = Object.fromEntries([...FIELDS.map(([k]) => [k, edit[k] || ""]), ["notes", edit.notes || ""], ["legal_form", edit.legal_form || ""]]);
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
      <PageHeader title="Клиенты" subtitle="Справочник заказчиков — подставляется в документы" actions={<Button variant="primary" onClick={() => setEdit({})}>+ Клиент</Button>} />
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
            <Field label="Заметки" className="sm:col-span-2">
              <Textarea value={edit.notes || ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Field>
            <div className="flex justify-between gap-2 sm:col-span-2">
              {edit.id ? (
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (!confirmAction("Удалить клиента?")) return;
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
