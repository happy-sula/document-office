"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtMoney } from "@/lib/client";
import { ORDER_STATUS_LABELS } from "@/lib/doctypes";
import { Badge, Button, Card, Empty, Input, Modal, PageHeader, Select, Spinner } from "@/components/ui";
import { ORDER_STATUS_COLOR, OrderForm, type Business } from "@/components/Orders";

type Row = {
  id: string;
  number: string;
  title: string;
  status: string;
  order_date: string;
  due_date: string | null;
  client_name: string;
  business_name: string;
  company_name: string | null;
  finance: { revenue: string; cost: string; gross_profit: string; received: string; client_balance: string; margin: string | null };
};

export default function OrdersPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [biz, setBiz] = useState<Business[]>([]);
  const [flt, setFlt] = useState({ q: "", business_id: "", status: "", date_from: "", date_to: "" });
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => {
    const p = new URLSearchParams(Object.entries(flt).filter(([, v]) => v));
    apiFetch<Row[]>(`/api/orders?${p}`).then(setRows);
  }, [flt]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    apiFetch<Business[]>("/api/businesses").then(setBiz);
  }, []);

  return (
    <>
      <PageHeader title="Заказы" subtitle="Жизненный цикл, расходы и прибыль каждого заказа" actions={<Button variant="primary" onClick={() => setCreating(true)}>+ Заказ</Button>} />
      <div className="mb-3 grid gap-2 sm:grid-cols-5">
        <Input placeholder="Номер, название, клиент" value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} />
        <Select value={flt.business_id} onChange={(e) => setFlt({ ...flt, business_id: e.target.value })}>
          <option value="">Все направления</option>
          {biz.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select value={flt.status} onChange={(e) => setFlt({ ...flt, status: e.target.value })}>
          <option value="">Любой статус</option>
          {Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Input type="date" value={flt.date_from} onChange={(e) => setFlt({ ...flt, date_from: e.target.value })} title="С даты" />
        <Input type="date" value={flt.date_to} onChange={(e) => setFlt({ ...flt, date_to: e.target.value })} title="По дату" />
      </div>
      <Card>
        {!rows ? (
          <div className="p-6">
            <Spinner />
          </div>
        ) : !rows.length ? (
          <Empty title="Заказов нет">Создайте первый заказ кнопкой «+ Заказ».</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2">№</th>
                  <th className="px-3 py-2">Заказ</th>
                  <th className="hidden px-3 py-2 md:table-cell">Направление</th>
                  <th className="px-3 py-2">Статус</th>
                  <th className="px-3 py-2 text-right">Выручка</th>
                  <th className="hidden px-3 py-2 text-right sm:table-cell">Расходы</th>
                  <th className="px-3 py-2 text-right">Прибыль</th>
                  <th className="hidden px-3 py-2 text-right lg:table-cell">Долг клиента</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer border-t border-line hover:bg-surface/60" onClick={() => router.push(`/orders/${r.id}`)}>
                    <td className="px-3 py-2 font-medium whitespace-nowrap">
                      <Link href={`/orders/${r.id}`}>{r.number}</Link>
                    </td>
                    <td className="max-w-xs px-3 py-2">
                      <div className="truncate">{r.title}</div>
                      <div className="truncate text-xs text-muted">
                        {fmtDate(r.order_date)} · {r.client_name || "без клиента"}
                      </div>
                    </td>
                    <td className="hidden px-3 py-2 md:table-cell">
                      {r.business_name}
                      {r.company_name && <div className="text-xs text-muted">{r.company_name}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <Badge color={ORDER_STATUS_COLOR[r.status]}>{ORDER_STATUS_LABELS[r.status]}</Badge>
                    </td>
                    <td className="px-3 py-2 text-right tabular">{fmtMoney(r.finance.revenue)}</td>
                    <td className="hidden px-3 py-2 text-right tabular sm:table-cell">{fmtMoney(r.finance.cost)}</td>
                    <td className={"px-3 py-2 text-right tabular " + (Number(r.finance.gross_profit) < 0 ? "text-red-700" : "")}>
                      {fmtMoney(r.finance.gross_profit)}
                      {r.finance.margin !== null && <div className="text-xs text-muted">{r.finance.margin}%</div>}
                    </td>
                    <td className="hidden px-3 py-2 text-right tabular lg:table-cell">{fmtMoney(Math.max(0, Number(r.finance.client_balance)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="Новый заказ" wide>
        {creating && <OrderForm onCancel={() => setCreating(false)} onSaved={(id) => router.push(`/orders/${id}`)} />}
      </Modal>
    </>
  );
}
