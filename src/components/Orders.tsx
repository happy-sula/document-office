"use client";

import { useEffect, useState } from "react";
import { apiFetch, todayAlmaty } from "@/lib/client";
import { ORDER_STATUS_LABELS } from "@/lib/doctypes";
import { Button, Field, Input, Select, Textarea, useToast } from "./ui";

export type Business = { id: string; name: string; code: string; company_id: string | null; archived: boolean };
type Company = { id: string; short_name: string };
type ClientOpt = { id: string; name: string; bin: string };

export const ORDER_STATUS_COLOR: Record<string, string> = {
  new: "gray",
  pricing: "slate",
  awaiting_payment: "amber",
  paid: "green",
  production: "indigo",
  review: "indigo",
  ready: "blue",
  delivered: "blue",
  closed: "slate",
  cancelled: "red",
};

export function OrderForm({ initial, onSaved, onCancel }: { initial?: Record<string, string | null>; onSaved: (id: string) => void; onCancel: () => void }) {
  const toast = useToast();
  const [biz, setBiz] = useState<Business[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [clients, setClients] = useState<ClientOpt[]>([]);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Record<string, string>>({
    title: "",
    business_id: "",
    company_id: "",
    client_id: "",
    client_name: "",
    number: "",
    order_date: todayAlmaty(),
    due_date: "",
    description: "",
    sale_amount: "",
    status: "new",
    ...Object.fromEntries(Object.entries(initial || {}).map(([k, v]) => [k, v ?? ""])),
  });
  const [newClient, setNewClient] = useState<{ name: string; bin: string } | null>(null);
  useEffect(() => {
    apiFetch<Business[]>("/api/businesses").then((b) => {
      setBiz(b.filter((x) => !x.archived));
      setF((x) => (x.business_id || !b.length ? x : { ...x, business_id: b[0].id }));
    });
    apiFetch<Company[]>("/api/companies").then(setCompanies);
    apiFetch<ClientOpt[]>("/api/clients?limit=1000").then(setClients);
  }, []);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy(true);
    try {
      let clientId = f.client_id;
      if (newClient?.name) {
        const c = await apiFetch<{ id: string }>("/api/clients", { method: "POST", json: { name: newClient.name, bin: newClient.bin, roles: ["client"] } });
        clientId = c.id;
      }
      const body = { ...f, client_id: clientId || null, company_id: f.company_id || null, due_date: f.due_date || null, sale_amount: f.sale_amount || "0" };
      const r = initial?.id
        ? await apiFetch<{ id: string }>(`/api/orders/${initial.id}`, { method: "PUT", json: body })
        : await apiFetch<{ id: string }>("/api/orders", { method: "POST", json: body });
      toast.ok("Заказ сохранён");
      onSaved(r.id);
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Название заказа" className="sm:col-span-2">
        <Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Печать каталогов А4, 500 шт" />
      </Field>
      <Field label="Направление бизнеса">
        <Select value={f.business_id} onChange={(e) => set("business_id", e.target.value)}>
          {biz.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Компания (юр. лицо)" hint="Чьи документы и деньги относятся к заказу">
        <Select value={f.company_id} onChange={(e) => set("company_id", e.target.value)}>
          <option value="">— по направлению / позже —</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.short_name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Клиент" className="sm:col-span-2" hint={!newClient ? <button className="text-accent" onClick={() => setNewClient({ name: "", bin: "" })}>+ новый клиент</button> : undefined}>
        {newClient ? (
          <div className="flex gap-2">
            <Input placeholder="Наименование" value={newClient.name} onChange={(e) => setNewClient({ ...newClient, name: e.target.value })} />
            <Input placeholder="ИИН/БИН" className="max-w-40" value={newClient.bin} onChange={(e) => setNewClient({ ...newClient, bin: e.target.value.replace(/\D/g, "").slice(0, 12) })} />
            <Button variant="ghost" onClick={() => setNewClient(null)}>
              ✕
            </Button>
          </div>
        ) : (
          <Select value={f.client_id} onChange={(e) => set("client_id", e.target.value)}>
            <option value="">— не выбран —</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.bin}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Продажная стоимость, ₸">
        <Input inputMode="decimal" value={f.sale_amount} onChange={(e) => set("sale_amount", e.target.value)} />
      </Field>
      <Field label="Номер" hint="Пусто — автоматически (PS-0001…)">
        <Input value={f.number} onChange={(e) => set("number", e.target.value)} />
      </Field>
      <Field label="Дата создания">
        <Input type="date" value={f.order_date} onChange={(e) => set("order_date", e.target.value)} />
      </Field>
      <Field label="Срок выполнения">
        <Input type="date" value={f.due_date} onChange={(e) => set("due_date", e.target.value)} />
      </Field>
      {!initial?.id && (
        <Field label="Статус">
          <Select value={f.status} onChange={(e) => set("status", e.target.value)}>
            {Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Описание" className="sm:col-span-2">
        <Textarea value={f.description} onChange={(e) => set("description", e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button onClick={onCancel}>Отмена</Button>
        <Button variant="primary" loading={busy} onClick={save}>
          Сохранить
        </Button>
      </div>
    </div>
  );
}

