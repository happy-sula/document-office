"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtDateTime, fmtMoney, todayAlmaty } from "@/lib/client";
import { DOC_TYPES, EXPENSE_CATEGORY_LABELS, ORDER_STATUS_LABELS, PAY_METHODS, PAYMENT_LABELS, docTypeLabel } from "@/lib/doctypes";
import { Badge, Button, Card, Field, Input, LinkButton, Modal, PageHeader, Select, Spinner, Tabs, useToast } from "@/components/ui";
import { StatusBadge } from "@/components/Catalog";
import { PaymentsCard, askReason, type Payment } from "@/components/Finance";
import { ORDER_STATUS_COLOR, OrderForm } from "@/components/Orders";
import { useMe } from "@/components/Shell";

type Fin = {
  revenue: string;
  cost: string;
  gross_profit: string;
  planned_cost: string;
  planned_profit: string;
  margin: string | null;
  received: string;
  client_balance: string;
  unpaid_expenses: string;
  cash_result: string;
};
type Expense = {
  id: string;
  kind: "planned" | "actual";
  category: string;
  amount: string;
  expense_date: string;
  counterparty_id: string | null;
  counterparty_name: string | null;
  payee: string;
  description: string;
  payment_method: string;
  payment_status: "unpaid" | "paid";
  paid_at: string | null;
  file_id: string | null;
  file_name: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
};
type Order = {
  id: string;
  number: string;
  title: string;
  status: string;
  business_id: string;
  business_name: string;
  company_id: string | null;
  company_name: string | null;
  client_id: string | null;
  client_name: string;
  order_date: string;
  due_date: string | null;
  description: string;
  sale_amount: string;
  finance: Fin;
  discounts: string;
  extras: string;
  expenses: Expense[];
  adjustments: { id: string; kind: "discount" | "extra"; amount: string; adj_date: string; note: string; cancelled_at: string | null; cancel_reason: string | null }[];
  documents: { id: string; doc_type: string; number: string; doc_date: string; status: string; payment_status: string; total: string; paid_amount: string; title: string; company_name: string }[];
  payments: Payment[];
  events: { id: number; action: string; details: Record<string, unknown>; at: string; user_name: string | null }[];
};

const EVENT: Record<string, string> = {
  created: "Заказ создан",
  updated: "Заказ изменён",
  status: "Статус",
  "expense.add": "Добавлен расход",
  "expense.update": "Расход изменён",
  "expense.cancel": "Расход отменён",
  "expense.file": "Прикреплён чек/документ",
  "discount.add": "Скидка",
  "extra.add": "Доп. поступление",
  "discount.cancel": "Скидка отменена",
  "extra.cancel": "Доп. поступление отменено",
  "payment.add": "Платёж",
  "payment.refund": "Возврат",
  "payment.cancel": "Платёж отменён",
  "document.link": "Привязан документ",
  "document.unlink": "Документ отвязан",
};
const RANK: Record<string, number> = { owner: 4, admin: 3, manager: 2, employee: 1 };
const emptyExpense = () => ({ kind: "actual", category: "materials", amount: "", expense_date: todayAlmaty(), counterparty_id: "", payee: "", description: "", payment_method: "", payment_status: "unpaid", paid_at: "" });

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const me = useMe();
  const isManager = (RANK[me?.user?.role || ""] || 0) >= 2;
  const [o, setO] = useState<Order | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState("finance");
  const [editing, setEditing] = useState(false);
  const [exp, setExp] = useState<(ReturnType<typeof emptyExpense> & { id?: string }) | null>(null);
  const [contractors, setContractors] = useState<{ id: string; name: string }[]>([]);
  const [companies, setCompanies] = useState<{ id: string; short_name: string }[]>([]);
  const [linkQ, setLinkQ] = useState("");
  const [linkList, setLinkList] = useState<{ id: string; doc_type: string; number: string; doc_date: string; client_name: string; company_name: string; order_id: string | null }[]>([]);
  const [busy, setBusy] = useState("");

  const load = useCallback(() => apiFetch<Order>(`/api/orders/${id}`).then(setO).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    load();
    apiFetch<{ id: string; name: string }[]>("/api/clients?limit=1000").then(setContractors);
    apiFetch<{ id: string; short_name: string }[]>("/api/companies").then(setCompanies);
  }, [load]);
  useEffect(() => {
    if (!o || tab !== "documents") return;
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: "30", ...(o.company_id ? { company_id: o.company_id } : {}), ...(linkQ ? { q: linkQ } : o.client_id ? { client_id: o.client_id } : {}) });
      apiFetch<{ rows: typeof linkList }>(`/api/documents?${p}`).then((r) => setLinkList(r.rows.filter((d) => !d.order_id)));
    }, 250);
    return () => clearTimeout(t);
  }, [o, tab, linkQ]);

  if (err) return <p className="text-sm text-red-600">{err}</p>;
  if (!o) return <Spinner />;
  const f = o.finance;

  async function act(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name);
    try {
      await fn();
      if (ok) toast.ok(ok);
      await load();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }
  const setStatus = (status: string) => {
    let note = "";
    if (status === "cancelled") {
      const r = askReason("Причина отмены заказа:");
      if (!r) return;
      note = r;
    }
    act("status", () => apiFetch(`/api/orders/${id}/status`, { method: "POST", json: { status, note } }), "Статус изменён");
  };
  async function saveExpense() {
    if (!exp) return;
    const body = { ...exp, counterparty_id: exp.counterparty_id || null, paid_at: exp.paid_at || null };
    await act("exp", async () => {
      if (exp.id) await apiFetch(`/api/orders/${id}/expenses/${exp.id}`, { method: "PUT", json: body });
      else await apiFetch(`/api/orders/${id}/expenses`, { method: "POST", json: body });
      setExp(null);
    }, "Расход сохранён");
  }
  async function upload(e: Expense, file: File) {
    const fd = new FormData();
    fd.append("file", file);
    await act("file" + e.id, () => apiFetch(`/api/orders/${id}/expenses/${e.id}`, { method: "POST", body: fd }), "Файл прикреплён");
  }

  const active = o.expenses.filter((e) => !e.cancelled_at);
  const kpi: [string, string | null, string?][] = [
    ["Выручка", f.revenue, "продажа − скидки + доп. поступления"],
    ["Себестоимость", f.cost, "фактические расходы"],
    ["Валовая прибыль", f.gross_profit, f.margin !== null ? `рентабельность ${f.margin}%` : undefined],
    ["Плановая прибыль", f.planned_profit, `план расходов ${fmtMoney(f.planned_cost)}`],
    ["Получено от клиента", f.received, "за вычетом возвратов"],
    ["Остаток оплаты клиента", f.client_balance, Number(f.client_balance) < 0 ? "переплата" : undefined],
    ["Неоплаченные расходы", f.unpaid_expenses, "долг подрядчикам/поставщикам"],
    ["Денежный результат", f.cash_result, "получено − оплаченные расходы (не прибыль!)"],
  ];

  return (
    <>
      <div className="mb-2 text-sm text-muted">
        <Link href="/orders" className="hover:text-ink">
          Заказы
        </Link>{" "}
        / {o.business_name}
      </div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.number} · {o.title} <Badge color={ORDER_STATUS_COLOR[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge>
          </span>
        }
        subtitle={
          <>
            {fmtDate(o.order_date)}
            {o.due_date && ` · срок ${fmtDate(o.due_date)}`} · {o.company_name || "компания не выбрана"} ·{" "}
            {o.client_id ? (
              <Link className="text-accent" href={`/clients/${o.client_id}`}>
                {o.client_name}
              </Link>
            ) : (
              o.client_name || "без клиента"
            )}
          </>
        }
        actions={<Button onClick={() => setEditing(true)}>Изменить</Button>}
      />

      <Card className="mb-4" title="Статус заказа">
        <div className="flex flex-wrap gap-1.5 p-3">
          {Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => (
            <Button key={k} size="sm" variant={o.status === k ? "primary" : "secondary"} disabled={busy === "status" || o.status === k} onClick={() => setStatus(k)}>
              {v}
            </Button>
          ))}
        </div>
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        {kpi.map(([label, v, hint]) => (
          <div key={label} className="rounded-lg border border-line bg-white p-3">
            <div className="text-xs text-muted">{label}</div>
            <div className={"text-lg font-semibold tabular " + (Number(v) < 0 ? "text-red-700" : "")}>{fmtMoney(v)}</div>
            {hint && <div className="text-xs text-muted">{hint}</div>}
          </div>
        ))}
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "finance", label: "Расходы и корректировки", count: active.length },
          { id: "documents", label: "Документы", count: o.documents.length },
          { id: "payments", label: "Оплаты клиента", count: o.payments.filter((p) => !p.cancelled_at).length },
          { id: "history", label: "История" },
        ]}
      />
      <div className="mt-3">
        {tab === "finance" && (
          <div className="space-y-4">
            <Card title="Расходы" actions={<Button size="sm" onClick={() => setExp(emptyExpense())}>+ Расход</Button>}>
              {!o.expenses.length ? (
                <p className="p-4 text-sm text-muted">Расходов нет</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-surface text-left text-xs text-muted">
                      <tr>
                        <th className="px-3 py-2">Дата</th>
                        <th className="px-3 py-2">Категория</th>
                        <th className="px-3 py-2">Получатель / описание</th>
                        <th className="px-3 py-2">Вид</th>
                        <th className="px-3 py-2">Оплата</th>
                        <th className="px-3 py-2 text-right">Сумма</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {o.expenses.map((e) => (
                        <tr key={e.id} className={"border-t border-line " + (e.cancelled_at ? "opacity-50 line-through" : "")}>
                          <td className="px-3 py-2 whitespace-nowrap">{fmtDate(e.expense_date)}</td>
                          <td className="px-3 py-2">{EXPENSE_CATEGORY_LABELS[e.category]}</td>
                          <td className="max-w-xs px-3 py-2">
                            <div className="truncate">{e.counterparty_name || e.payee || "—"}</div>
                            <div className="truncate text-xs text-muted">{e.description}</div>
                            {e.cancelled_at && <div className="text-xs">отменён: {e.cancel_reason}</div>}
                          </td>
                          <td className="px-3 py-2">{e.kind === "planned" ? <Badge color="slate">План</Badge> : <Badge color="blue">Факт</Badge>}</td>
                          <td className="px-3 py-2">
                            {e.kind === "actual" && (e.payment_status === "paid" ? <Badge color="green">Оплачен{e.payment_method ? ` · ${PAY_METHODS[e.payment_method]}` : ""}</Badge> : <Badge color="amber">Не оплачен</Badge>)}
                          </td>
                          <td className="px-3 py-2 text-right tabular">{fmtMoney(e.amount)}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {e.file_id && (
                              <a className="mr-2 text-accent" href={`/api/files/${e.file_id}`} title={e.file_name || ""}>
                                Чек
                              </a>
                            )}
                            {!e.cancelled_at && (
                              <>
                                <label className="mr-2 cursor-pointer text-accent">
                                  {busy === "file" + e.id ? "…" : e.file_id ? "Заменить" : "Прикрепить"}
                                  <input type="file" className="hidden" onChange={(ev) => ev.target.files?.[0] && upload(e, ev.target.files[0])} />
                                </label>
                                <button
                                  className="mr-2 text-accent"
                                  onClick={() =>
                                    setExp({
                                      id: e.id,
                                      kind: e.kind,
                                      category: e.category,
                                      amount: e.amount,
                                      expense_date: e.expense_date,
                                      counterparty_id: e.counterparty_id || "",
                                      payee: e.payee,
                                      description: e.description,
                                      payment_method: e.payment_method,
                                      payment_status: e.payment_status,
                                      paid_at: e.paid_at || "",
                                    })
                                  }
                                >
                                  Изменить
                                </button>
                                {isManager && (
                                  <button
                                    className="text-red-700"
                                    onClick={() => {
                                      const r = askReason("Причина отмены расхода (останется в истории):");
                                      if (r) act("cx", () => apiFetch(`/api/orders/${id}/expenses/${e.id}`, { method: "PATCH", json: { cancel_reason: r } }), "Расход отменён");
                                    }}
                                  >
                                    Отменить
                                  </button>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card
              title="Скидки и дополнительные поступления"
              actions={
                isManager && (
                  <span className="flex gap-1">
                    {(["discount", "extra"] as const).map((k) => (
                      <Button
                        key={k}
                        size="sm"
                        onClick={() => {
                          const amount = askReason(k === "discount" ? "Сумма скидки, ₸:" : "Сумма доп. поступления, ₸:");
                          if (!amount) return;
                          const note = window.prompt("Комментарий (необязательно):") || "";
                          act("adj", () => apiFetch(`/api/orders/${id}/adjustments`, { method: "POST", json: { kind: k, amount, note } }), "Сохранено");
                        }}
                      >
                        {k === "discount" ? "+ Скидка" : "+ Доп. поступление"}
                      </Button>
                    ))}
                  </span>
                )
              }
            >
              {!o.adjustments.length ? (
                <p className="p-4 text-sm text-muted">Продажная стоимость {fmtMoney(o.sale_amount)} без корректировок</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {o.adjustments.map((a) => (
                    <li key={a.id} className={"flex items-center justify-between gap-2 px-4 py-2 " + (a.cancelled_at ? "opacity-50 line-through" : "")}>
                      <span>
                        {a.kind === "discount" ? "Скидка" : "Доп. поступление"} <b className="tabular">{fmtMoney(a.amount)}</b> · {fmtDate(a.adj_date)} {a.note && <span className="text-muted">· {a.note}</span>}
                      </span>
                      {isManager && !a.cancelled_at && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            const r = askReason("Причина отмены:");
                            if (r) act("adjc", () => apiFetch(`/api/orders/${id}/adjustments`, { method: "PATCH", json: { id: a.id, cancel_reason: r } }));
                          }}
                        >
                          Отменить
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}

        {tab === "documents" && (
          <div className="space-y-4">
            <Card
              title="Документы заказа"
              actions={
                <span className="flex flex-wrap gap-1">
                  {DOC_TYPES.filter((t) => ["invoice", "avr", "waybill", "contract", "esf", "offer"].includes(t.id)).map((t) => (
                    <LinkButton key={t.id} size="sm" href={`/create?type=${t.id}&order=${o.id}${o.company_id ? `&company=${o.company_id}` : ""}`}>
                      + {t.short}
                    </LinkButton>
                  ))}
                </span>
              }
            >
              {!o.documents.length ? (
                <p className="p-4 text-sm text-muted">К заказу пока не привязаны документы</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {o.documents.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                      <span className="min-w-0">
                        <Link className="text-accent" href={`/documents/${d.id}`}>
                          {docTypeLabel(d.doc_type)} №{d.number || "—"}
                        </Link>{" "}
                        от {fmtDate(d.doc_date)} · {d.company_name} <StatusBadge status={d.status} />
                        {d.doc_type === "invoice" && d.status !== "draft" && <span className="text-xs text-muted"> · {PAYMENT_LABELS[d.payment_status]} {fmtMoney(d.paid_amount)} из {fmtMoney(d.total)}</span>}
                      </span>
                      {isManager && (
                        <Button size="sm" variant="ghost" onClick={() => window.confirm("Отвязать документ от заказа? Документ не удаляется.") && act("unlink", () => apiFetch(`/api/orders/${id}/documents?document_id=${d.id}`, { method: "DELETE" }))}>
                          Отвязать
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Привязать существующий документ">
              <div className="space-y-2 p-3">
                <Input placeholder="Поиск по номеру, клиенту, БИН" value={linkQ} onChange={(e) => setLinkQ(e.target.value)} />
                <ul className="divide-y divide-line text-sm">
                  {linkList.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate">
                        {docTypeLabel(d.doc_type)} №{d.number} от {fmtDate(d.doc_date)} · {d.client_name} · <span className="text-muted">{d.company_name}</span>
                      </span>
                      <Button size="sm" onClick={() => act("link", () => apiFetch(`/api/orders/${id}/documents`, { method: "POST", json: { document_id: d.id } }), "Документ привязан")}>
                        Привязать
                      </Button>
                    </li>
                  ))}
                  {!linkList.length && <li className="py-2 text-muted">Нет подходящих непривязанных документов</li>}
                </ul>
              </div>
            </Card>
          </div>
        )}

        {tab === "payments" && (
          <PaymentsCard
            title="Оплаты клиента по заказу"
            payments={o.payments}
            postUrl={`/api/orders/${id}/payments`}
            suggested={String(Math.max(0, Number(f.client_balance)))}
            onChange={load}
            canEdit={isManager}
            needCompany={!o.company_id}
            companies={companies}
          />
        )}

        {tab === "history" && (
          <Card>
            <ul className="divide-y divide-line text-sm">
              {o.events.map((e) => (
                <li key={e.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                  <span>
                    {EVENT[e.action] || e.action}
                    <span className="text-xs text-muted">
                      {e.action === "status" && ` ${ORDER_STATUS_LABELS[String(e.details.from)] ?? ""} → ${ORDER_STATUS_LABELS[String(e.details.to)] ?? ""}${e.details.note ? ` (${e.details.note})` : ""}`}
                      {e.details.amount ? ` · ${fmtMoney(String(e.details.amount))}` : ""}
                      {e.details.reason ? ` · ${e.details.reason}` : ""}
                      {e.details.number ? ` · №${e.details.number}` : ""}
                    </span>
                  </span>
                  <span className="text-xs text-muted">
                    {fmtDateTime(e.at)}
                    {e.user_name ? ` · ${e.user_name}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="Заказ" wide>
        {editing && (
          <OrderForm
            initial={{ id: o.id, title: o.title, business_id: o.business_id, company_id: o.company_id, client_id: o.client_id, client_name: o.client_name, number: o.number, order_date: o.order_date, due_date: o.due_date, description: o.description, sale_amount: o.sale_amount, status: o.status }}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              load();
            }}
          />
        )}
      </Modal>
      <Modal open={Boolean(exp)} onClose={() => setExp(null)} title={exp?.id ? "Расход" : "Новый расход"}>
        {exp && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Вид">
              <Select value={exp.kind} onChange={(e) => setExp({ ...exp, kind: e.target.value, ...(e.target.value === "planned" ? { payment_status: "unpaid" } : {}) })}>
                <option value="actual">Фактический</option>
                <option value="planned">Запланированный</option>
              </Select>
            </Field>
            <Field label="Категория">
              <Select value={exp.category} onChange={(e) => setExp({ ...exp, category: e.target.value })}>
                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Сумма, ₸">
              <Input inputMode="decimal" value={exp.amount} onChange={(e) => setExp({ ...exp, amount: e.target.value })} />
            </Field>
            <Field label="Дата">
              <Input type="date" value={exp.expense_date} onChange={(e) => setExp({ ...exp, expense_date: e.target.value })} />
            </Field>
            <Field label="Подрядчик / поставщик (из справочника)" className="sm:col-span-2">
              <Select value={exp.counterparty_id} onChange={(e) => setExp({ ...exp, counterparty_id: e.target.value })}>
                <option value="">— не из справочника —</option>
                {contractors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            {!exp.counterparty_id && (
              <Field label="Получатель" className="sm:col-span-2">
                <Input value={exp.payee} onChange={(e) => setExp({ ...exp, payee: e.target.value })} placeholder="Курьер Иван, Kaspi магазин…" />
              </Field>
            )}
            <Field label="Описание" className="sm:col-span-2">
              <Input value={exp.description} onChange={(e) => setExp({ ...exp, description: e.target.value })} />
            </Field>
            {exp.kind === "actual" && (
              <>
                <Field label="Статус оплаты">
                  <Select value={exp.payment_status} onChange={(e) => setExp({ ...exp, payment_status: e.target.value })}>
                    <option value="unpaid">Не оплачен</option>
                    <option value="paid">Оплачен</option>
                  </Select>
                </Field>
                <Field label="Способ оплаты">
                  <Select value={exp.payment_method} onChange={(e) => setExp({ ...exp, payment_method: e.target.value })}>
                    {Object.entries(PAY_METHODS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
              </>
            )}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button onClick={() => setExp(null)}>Отмена</Button>
              <Button variant="primary" loading={busy === "exp"} onClick={saveExpense}>
                Сохранить
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
