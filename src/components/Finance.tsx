"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch, fmtDate, fmtMoney, todayAlmaty } from "@/lib/client";
import { PAY_METHODS } from "@/lib/doctypes";
import { Badge, Button, Card, Field, Input, Select, useToast } from "./ui";

export type Payment = {
  id: string;
  kind: "incoming" | "refund";
  amount: string;
  paid_at: string;
  method: string;
  reference: string;
  note: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
  document_id?: string | null;
  document_number?: string | null;
};

/** Ask for a mandatory reason; returns null when the user cancels. */
export function askReason(text: string): string | null {
  const r = typeof window !== "undefined" ? window.prompt(text) : null;
  if (r === null) return null;
  return r.trim() || null;
}

/**
 * List + registration of payments for a document or an order.
 * Payments are never deleted: a wrong one is cancelled with a reason.
 */
export function PaymentsCard({
  payments,
  postUrl,
  suggested,
  onChange,
  canEdit,
  title = "Оплаты",
  needCompany,
  companies,
}: {
  payments: Payment[];
  postUrl: string;
  suggested?: string;
  onChange: () => void;
  canEdit: boolean;
  title?: string;
  needCompany?: boolean;
  companies?: { id: string; short_name: string }[];
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ kind: "incoming", amount: "", paid_at: todayAlmaty(), method: "", reference: "", note: "", company_id: "" });

  async function submit() {
    setBusy(true);
    try {
      await apiFetch(postUrl, { method: "POST", json: { ...f, company_id: f.company_id || null } });
      toast.ok(f.kind === "refund" ? "Возврат зарегистрирован" : "Платёж зарегистрирован");
      setOpen(false);
      setF({ ...f, amount: "", reference: "", note: "" });
      onChange();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }
  async function cancel(p: Payment) {
    const reason = askReason("Причина отмены платежа (платёж останется в истории):");
    if (!reason) return;
    try {
      await apiFetch(`/api/payments/${p.id}`, { method: "PATCH", json: { cancel_reason: reason } });
      toast.ok("Платёж отменён");
      onChange();
    } catch (e) {
      toast.err(e);
    }
  }

  return (
    <Card
      title={title}
      actions={
        canEdit && (
          <Button
            size="sm"
            onClick={() => {
              setF((x) => ({ ...x, amount: x.amount || (suggested && Number(suggested) > 0 ? suggested : "") }));
              setOpen((v) => !v);
            }}
          >
            {open ? "Закрыть" : "+ Платёж"}
          </Button>
        )
      }
    >
      {open && (
        <div className="grid gap-2 border-b border-line p-3 sm:grid-cols-2">
          <Field label="Тип">
            <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="incoming">Поступление</option>
              <option value="refund">Возврат клиенту</option>
            </Select>
          </Field>
          <Field label="Сумма, ₸">
            <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </Field>
          <Field label="Дата">
            <Input type="date" value={f.paid_at} onChange={(e) => setF({ ...f, paid_at: e.target.value })} />
          </Field>
          <Field label="Способ">
            <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {Object.entries(PAY_METHODS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          {needCompany && (
            <Field label="Компания (юр. лицо)" className="sm:col-span-2">
              <Select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}>
                <option value="">— выберите —</option>
                {(companies || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.short_name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="№ платёжки / чека" hint="Защищает от повторной регистрации">
            <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          </Field>
          <Field label="Примечание">
            <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Button variant="primary" loading={busy} onClick={submit}>
              Зарегистрировать
            </Button>
          </div>
        </div>
      )}
      {!payments.length ? (
        <p className="p-4 text-sm text-muted">Платежей нет</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {payments.map((p) => (
            <li key={p.id} className={"flex flex-wrap items-center justify-between gap-2 px-4 py-2 " + (p.cancelled_at ? "opacity-50" : "")}>
              <div className="min-w-0">
                <div className={p.cancelled_at ? "line-through" : ""}>
                  {p.kind === "refund" ? <Badge color="amber">Возврат</Badge> : null} <b className="tabular">{fmtMoney(p.amount)}</b> · {fmtDate(p.paid_at)}
                  {p.method ? ` · ${PAY_METHODS[p.method]}` : ""}
                </div>
                <div className="text-xs text-muted">
                  {p.reference && `№ ${p.reference} `}
                  {p.note}
                  {p.document_id && p.document_number && (
                    <>
                      {" "}
                      · по <Link className="text-accent" href={`/documents/${p.document_id}`}>документу №{p.document_number}</Link>
                    </>
                  )}
                  {p.cancelled_at && ` · отменён: ${p.cancel_reason}`}
                </div>
              </div>
              {canEdit && !p.cancelled_at && (
                <Button size="sm" variant="ghost" onClick={() => cancel(p)}>
                  Отменить
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function Money({ v, strong, sign }: { v: string | number | null | undefined; strong?: boolean; sign?: boolean }) {
  const n = Number(v || 0);
  const cls = sign ? (n < 0 ? "text-red-700" : n > 0 ? "text-green-700" : "") : "";
  return <span className={`tabular ${strong ? "font-semibold" : ""} ${cls}`}>{fmtMoney(v || 0)}</span>;
}
