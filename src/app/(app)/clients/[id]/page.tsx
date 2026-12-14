"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtMoney } from "@/lib/client";
import { COUNTERPARTY_ROLE_LABELS, EXPENSE_CATEGORY_LABELS, ORDER_STATUS_LABELS, PAYMENT_LABELS, docTypeLabel } from "@/lib/doctypes";
import { Badge, Button, Card, LinkButton, PageHeader, Spinner, Tabs, useToast } from "@/components/ui";
import { StatusBadge } from "@/components/Catalog";

type Card_ = {
  id: string;
  name: string;
  bin: string;
  address: string;
  phone: string;
  email: string;
  contact_person: string;
  director_name: string;
  bank_name: string;
  iik: string;
  bik: string;
  notes: string;
  roles: string[];
  archived: boolean;
  invoiced_total: string;
  paid_total: string;
  debt_total: string;
  documents_count: number;
  orders_count: number;
  documents: { id: string; doc_type: string; number: string; doc_date: string; status: string; payment_status: string; total: string; paid_amount: string; company_name: string }[];
  orders: { id: string; number: string; title: string; status: string; order_date: string; sale_amount: string; business_name: string }[];
  payments: { id: string; kind: string; amount: string; paid_at: string; cancelled_at: string | null; document_id: string | null; document_number: string | null; order_id: string | null; order_number: string | null }[];
  expenses: { id: string; amount: string; expense_date: string; category: string; kind: string; payment_status: string; description: string; order_id: string; order_number: string }[];
};

export default function CounterpartyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const [c, setC] = useState<Card_ | null>(null);
  const [tab, setTab] = useState("documents");
  const load = () => apiFetch<Card_>(`/api/clients/${id}`).then(setC).catch((e) => toast.err(e));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!c) return <Spinner />;
  const kv: [string, string][] = [
    ["ИИН/БИН", c.bin],
    ["Адрес", c.address],
    ["Телефон", c.phone],
    ["Email", c.email],
    ["Контактное лицо", c.contact_person],
    ["Руководитель", c.director_name],
    ["Банк", [c.bank_name, c.bik, c.iik].filter(Boolean).join(", ")],
  ];
  return (
    <>
      <div className="mb-2 text-sm text-muted">
        <Link href="/clients" className="hover:text-ink">
          Контрагенты
        </Link>
      </div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.name}
            {c.roles.map((r) => (
              <Badge key={r} color={r === "client" ? "blue" : "slate"}>
                {COUNTERPARTY_ROLE_LABELS[r]}
              </Badge>
            ))}
            {c.archived && <Badge color="red">Архив</Badge>}
          </span>
        }
        actions={
          <>
            <LinkButton href={`/create?client=${c.id}`} variant="primary">
              + Документ
            </LinkButton>
            <Button
              onClick={async () => {
                try {
                  await apiFetch(`/api/clients/${c.id}`, { method: "PATCH", json: { archived: !c.archived } });
                  load();
                } catch (e) {
                  toast.err(e);
                }
              }}
            >
              {c.archived ? "Вернуть из архива" : "В архив"}
            </Button>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          ["Выставлено счетов", c.invoiced_total],
          ["Оплачено", c.paid_total],
          ["Задолженность", c.debt_total],
          ["Заказов / документов", null],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line bg-white p-3">
            <div className="text-xs text-muted">{k}</div>
            <div className={"text-lg font-semibold tabular " + (k === "Задолженность" && Number(v) > 0 ? "text-red-700" : "")}>{v === null ? `${c.orders_count} / ${c.documents_count}` : fmtMoney(v)}</div>
          </div>
        ))}
      </div>
      <Card className="mb-4" title="Реквизиты">
        <dl className="grid gap-x-6 gap-y-1 p-4 text-sm sm:grid-cols-2">
          {kv.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-muted">{k}</dt>
              <dd className="text-right">{v || "—"}</dd>
            </div>
          ))}
        </dl>
        {c.notes && <p className="px-4 pb-3 text-sm text-muted">{c.notes}</p>}
      </Card>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "documents", label: "Документы", count: c.documents.length },
          { id: "orders", label: "Заказы", count: c.orders.length },
          { id: "payments", label: "Платежи", count: c.payments.length },
          { id: "expenses", label: "Наши расходы ему", count: c.expenses.length },
        ]}
      />
      <Card className="mt-3">
        <ul className="divide-y divide-line text-sm">
          {tab === "documents" &&
            c.documents.map((d) => (
              <li key={d.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>
                  <Link className="text-accent" href={`/documents/${d.id}`}>
                    {docTypeLabel(d.doc_type)} №{d.number || "—"}
                  </Link>{" "}
                  от {fmtDate(d.doc_date)} · {d.company_name} <StatusBadge status={d.status} />
                </span>
                <span className="tabular">
                  {fmtMoney(d.total)}
                  {d.doc_type === "invoice" && d.status !== "draft" && <span className="text-xs text-muted"> · {PAYMENT_LABELS[d.payment_status]}</span>}
                </span>
              </li>
            ))}
          {tab === "orders" &&
            c.orders.map((o) => (
              <li key={o.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>
                  <Link className="text-accent" href={`/orders/${o.id}`}>
                    {o.number}
                  </Link>{" "}
                  {o.title} · {o.business_name} · {ORDER_STATUS_LABELS[o.status]}
                </span>
                <span className="tabular">{fmtMoney(o.sale_amount)}</span>
              </li>
            ))}
          {tab === "payments" &&
            c.payments.map((p) => (
              <li key={p.id} className={"flex flex-wrap justify-between gap-2 px-4 py-2 " + (p.cancelled_at ? "opacity-50 line-through" : "")}>
                <span>
                  {p.kind === "refund" ? "Возврат" : "Поступление"} · {fmtDate(p.paid_at)}
                  {p.document_id && (
                    <>
                      {" "}
                      · <Link className="text-accent" href={`/documents/${p.document_id}`}>документ №{p.document_number}</Link>
                    </>
                  )}
                  {p.order_id && (
                    <>
                      {" "}
                      · <Link className="text-accent" href={`/orders/${p.order_id}`}>заказ {p.order_number}</Link>
                    </>
                  )}
                </span>
                <span className="tabular">{fmtMoney(p.amount)}</span>
              </li>
            ))}
          {tab === "expenses" &&
            c.expenses.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>
                  {fmtDate(e.expense_date)} · {EXPENSE_CATEGORY_LABELS[e.category]} · <Link className="text-accent" href={`/orders/${e.order_id}`}>{e.order_number}</Link> {e.description}
                  {e.kind === "actual" && <span className="text-xs text-muted"> · {e.payment_status === "paid" ? "оплачен" : "не оплачен"}</span>}
                </span>
                <span className="tabular">{fmtMoney(e.amount)}</span>
              </li>
            ))}
        </ul>
      </Card>
    </>
  );
}
