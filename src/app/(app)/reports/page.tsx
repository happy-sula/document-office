"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtMoney } from "@/lib/client";
import { EXPENSE_CATEGORY_LABELS, ORDER_STATUS_LABELS } from "@/lib/doctypes";
import { Card, Input, PageHeader, Select, Spinner } from "@/components/ui";

type Agg = { orders: number; revenue: string; cost: string; profit: string; margin: string | null; received: string; payables: string; receivable: string };
type Report = {
  byCompany: { id: string; name: string; invoiced: string; invoices_count: number; receivables: string; unpaid_count: number; received: string; refunds: string }[];
  unpaidInvoices: { id: string; number: string; doc_date: string; due_date: string | null; total: string; paid_amount: string; client_name: string; company_name: string }[];
  businesses: (Agg & { id: string; name: string; months: (Agg & { month: string })[] })[];
  expensesByMonth: { business_name: string; month: string; category: string; amount: string }[];
  payables: { id: string; amount: string; expense_date: string; category: string; payee: string; order_id: string; order_number: string; business_name: string }[];
};

const firstOfYear = () => `${new Date().getFullYear()}-01-01`;

export default function ReportsPage() {
  const [f, setF] = useState({ date_from: firstOfYear(), date_to: "", company_id: "", business_id: "", client_id: "", status: "" });
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const [companies, setCompanies] = useState<{ id: string; short_name: string }[]>([]);
  const [biz, setBiz] = useState<{ id: string; name: string }[]>([]);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    apiFetch<typeof companies>("/api/companies").then(setCompanies);
    apiFetch<typeof biz>("/api/businesses").then(setBiz);
    apiFetch<typeof clients>("/api/clients?limit=1000").then(setClients);
  }, []);
  useEffect(() => {
    const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    setR(null);
    apiFetch<Report>(`/api/reports?${p}`).then(setR).catch((e) => setErr(e.message));
  }, [f]);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const maxMonth = r ? Math.max(1, ...r.businesses.flatMap((b) => b.months.map((m) => Math.max(Number(m.revenue), Number(m.cost))))) : 1;

  return (
    <>
      <PageHeader title="Финансовая панель" subtitle="Юр. лица и направления бизнеса считаются раздельно — показатели не смешиваются" />
      <div className="mb-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Input type="date" value={f.date_from} onChange={(e) => set("date_from", e.target.value)} title="С даты" />
        <Input type="date" value={f.date_to} onChange={(e) => set("date_to", e.target.value)} title="По дату" />
        <Select value={f.company_id} onChange={(e) => set("company_id", e.target.value)}>
          <option value="">Все компании</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.short_name}
            </option>
          ))}
        </Select>
        <Select value={f.business_id} onChange={(e) => set("business_id", e.target.value)}>
          <option value="">Все направления</option>
          {biz.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select value={f.client_id} onChange={(e) => set("client_id", e.target.value)}>
          <option value="">Все клиенты</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select value={f.status} onChange={(e) => set("status", e.target.value)}>
          <option value="">Любой статус заказа</option>
          {Object.entries(ORDER_STATUS_LABELS)
            .filter(([k]) => k !== "cancelled")
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </Select>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!r ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <Card title="Направления бизнеса (по заказам)">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2">Направление</th>
                    <th className="px-3 py-2 text-right">Заказов</th>
                    <th className="px-3 py-2 text-right">Выручка</th>
                    <th className="px-3 py-2 text-right">Себестоимость</th>
                    <th className="px-3 py-2 text-right">Прибыль</th>
                    <th className="px-3 py-2 text-right">Рентаб.</th>
                    <th className="px-3 py-2 text-right">Получено</th>
                    <th className="px-3 py-2 text-right">Дебиторка</th>
                    <th className="px-3 py-2 text-right">Кредиторка</th>
                  </tr>
                </thead>
                <tbody>
                  {r.businesses.map((b) => (
                    <tr key={b.id} className="border-t border-line">
                      <td className="px-3 py-2 font-medium">{b.name}</td>
                      <td className="px-3 py-2 text-right">{b.orders}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(b.revenue)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(b.cost)}</td>
                      <td className={"px-3 py-2 text-right font-semibold tabular " + (Number(b.profit) < 0 ? "text-red-700" : "text-green-700")}>{fmtMoney(b.profit)}</td>
                      <td className="px-3 py-2 text-right">{b.margin !== null ? `${b.margin}%` : "—"}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(b.received)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(b.receivable)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(b.payables)}</td>
                    </tr>
                  ))}
                  {!r.businesses.length && (
                    <tr>
                      <td colSpan={9} className="px-3 py-4 text-center text-muted">
                        Нет заказов за период
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {r.businesses.map((b) => (
            <Card key={b.id} title={`${b.name}: по месяцам`}>
              <div className="space-y-1.5 p-4">
                {b.months.map((m) => (
                  <div key={m.month} className="grid grid-cols-[70px_minmax(0,1fr)_120px] items-center gap-2 text-xs">
                    <span className="text-muted">{m.month}</span>
                    <span className="space-y-0.5">
                      <span className="block h-2 rounded bg-blue-500" style={{ width: `${(Number(m.revenue) / maxMonth) * 100}%` }} title={`Выручка ${fmtMoney(m.revenue)}`} />
                      <span className="block h-2 rounded bg-amber-500" style={{ width: `${(Number(m.cost) / maxMonth) * 100}%` }} title={`Расходы ${fmtMoney(m.cost)}`} />
                    </span>
                    <span className={"text-right tabular " + (Number(m.profit) < 0 ? "text-red-700" : "")}>{fmtMoney(m.profit)}</span>
                  </div>
                ))}
                <p className="pt-1 text-xs text-muted">
                  <span className="mr-1 inline-block h-2 w-3 rounded bg-blue-500" />
                  выручка <span className="mr-1 ml-3 inline-block h-2 w-3 rounded bg-amber-500" />
                  себестоимость, справа — прибыль (по месяцу создания заказа)
                </p>
              </div>
            </Card>
          ))}

          <Card title="Юридические лица (по счетам и платежам)">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2">Компания</th>
                    <th className="px-3 py-2 text-right">Выставлено счетов</th>
                    <th className="px-3 py-2 text-right">Поступило</th>
                    <th className="px-3 py-2 text-right">Возвраты</th>
                    <th className="px-3 py-2 text-right">Дебиторская задолженность</th>
                    <th className="px-3 py-2 text-right">Неоплаченных</th>
                  </tr>
                </thead>
                <tbody>
                  {r.byCompany.map((c) => (
                    <tr key={c.id} className="border-t border-line">
                      <td className="px-3 py-2 font-medium">{c.name}</td>
                      <td className="px-3 py-2 text-right tabular">
                        {fmtMoney(c.invoiced)} <span className="text-xs text-muted">({c.invoices_count})</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(c.received)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(c.refunds)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(c.receivables)}</td>
                      <td className="px-3 py-2 text-right">{c.unpaid_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-3 py-2 text-xs text-muted">
              Дебиторская задолженность — по всем неоплаченным счетам на сегодня (включая импортированные из Drive). Старые оплаченные счета отметьте в карточке счёта: «Подтвердить оплату вручную».
            </p>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={`Неоплаченные счета (${r.unpaidInvoices.length})`}>
              <ul className="max-h-96 divide-y divide-line overflow-auto text-sm">
                {r.unpaidInvoices.map((d) => {
                  const overdue = d.due_date && d.due_date < new Date().toISOString().slice(0, 10);
                  return (
                    <li key={d.id} className="flex justify-between gap-2 px-4 py-1.5">
                      <span className="min-w-0 truncate">
                        <Link className="text-accent" href={`/documents/${d.id}`}>
                          №{d.number}
                        </Link>{" "}
                        {fmtDate(d.doc_date)} · {d.client_name} <span className="text-xs text-muted">{d.company_name}</span>
                        {overdue && <span className="text-xs text-red-700"> · просрочен с {fmtDate(d.due_date)}</span>}
                      </span>
                      <span className="tabular whitespace-nowrap">{fmtMoney(Number(d.total) - Number(d.paid_amount))}</span>
                    </li>
                  );
                })}
              </ul>
            </Card>
            <Card title={`Кредиторская задолженность — неоплаченные расходы (${r.payables.length})`}>
              <ul className="max-h-96 divide-y divide-line overflow-auto text-sm">
                {r.payables.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2 px-4 py-1.5">
                    <span className="min-w-0 truncate">
                      <Link className="text-accent" href={`/orders/${p.order_id}`}>
                        {p.order_number}
                      </Link>{" "}
                      {fmtDate(p.expense_date)} · {EXPENSE_CATEGORY_LABELS[p.category]} · {p.payee || "—"} <span className="text-xs text-muted">{p.business_name}</span>
                    </span>
                    <span className="tabular whitespace-nowrap">{fmtMoney(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Card title="Расходы по месяцам (по дате расхода)">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2">Месяц</th>
                    <th className="px-3 py-2">Направление</th>
                    <th className="px-3 py-2">Категория</th>
                    <th className="px-3 py-2 text-right">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {r.expensesByMonth.map((e, i) => (
                    <tr key={i} className="border-t border-line">
                      <td className="px-3 py-1.5">{e.month}</td>
                      <td className="px-3 py-1.5">{e.business_name}</td>
                      <td className="px-3 py-1.5">{EXPENSE_CATEGORY_LABELS[e.category]}</td>
                      <td className="px-3 py-1.5 text-right tabular">{fmtMoney(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
