"use client";

import { useState } from "react";
import { apiFetch, fmtDate, fmtMoney, todayAlmaty } from "@/lib/client";
import { PAY_METHODS } from "@/lib/doctypes";
import { Badge, Button, Card, Field, Input, Modal, Select, Textarea, cx, useToast } from "./ui";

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
  user_name?: string | null;
};

export type PayDoc = {
  id: string;
  doc_type: string;
  status: string;
  total: string;
  paid_amount?: string | null;
  payment_status: string;
  manual_paid_reason?: string | null;
};

type PayState = "unpaid" | "partial" | "paid";
const STATES: { id: PayState; label: string; on: string; off: string }[] = [
  { id: "unpaid", label: "Не оплачено", on: "bg-red-600 text-white border-red-600", off: "text-red-700 border-red-200 hover:bg-red-50" },
  { id: "partial", label: "Частично", on: "bg-amber-500 text-white border-amber-500", off: "text-amber-700 border-amber-200 hover:bg-amber-50" },
  { id: "paid", label: "Оплачено", on: "bg-green-600 text-white border-green-600", off: "text-green-700 border-green-200 hover:bg-green-50" },
];

export function payState(d: PayDoc): PayState {
  if (d.payment_status === "paid" || d.payment_status === "overpaid") return "paid";
  if (d.payment_status === "partial") return "partial";
  return "unpaid";
}
export const remainderOf = (d: PayDoc) => Math.max(0, Math.round((Number(d.total) - Number(d.paid_amount || 0)) * 100) / 100);
export const payTracked = (d: PayDoc) => d.doc_type === "invoice" && !["draft", "cancelled"].includes(d.status);

/** Colored payment badge for lists. */
export function PaymentBadge({ d }: { d: PayDoc }) {
  if (!payTracked(d)) return null;
  const s = payState(d);
  const color = s === "paid" ? "green" : s === "partial" ? "amber" : "red";
  return (
    <Badge color={color} title={d.manual_paid_reason ? `Подтверждено вручную: ${d.manual_paid_reason}` : undefined}>
      {STATES.find((x) => x.id === s)!.label}
      {s === "partial" && ` · ост. ${fmtMoney(remainderOf(d))}`}
      {d.manual_paid_reason && s === "paid" ? " (вручную)" : ""}
    </Badge>
  );
}

/**
 * Three-state payment switch. Every change goes through a small form, so a single accidental click
 * never changes the document: "Оплачено"/"Частично" ask for the date and amount, "Не оплачено" asks for a reason.
 */
export function PaymentSwitch({ d, onChange, canEdit, compact }: { d: PayDoc; onChange: () => void; canEdit: boolean; compact?: boolean }) {
  const toast = useToast();
  const [target, setTarget] = useState<PayState | null>(null);
  const [f, setF] = useState({ amount: "", paid_at: todayAlmaty(), method: "", reference: "", note: "", reason: "" });
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!payTracked(d)) return null;
  const cur = payState(d);
  const rem = remainderOf(d);

  function open(t: PayState) {
    if (!canEdit) return;
    setTarget(t);
    setManual(false);
    setF({ amount: t === "paid" ? String(rem || "") : "", paid_at: todayAlmaty(), method: "", reference: "", note: "", reason: "" });
  }

  async function submit() {
    setBusy(true);
    try {
      if (target === "unpaid") {
        if (!f.reason.trim()) throw new Error("Укажите причину");
        await apiFetch(`/api/documents/${d.id}/payments`, { method: "DELETE", json: { reason: f.reason } });
        toast.ok("Отмечено как не оплачено. Платежи сохранены в истории как отменённые.");
      } else if (manual) {
        if (!f.reason.trim()) throw new Error("Укажите основание ручного подтверждения");
        await apiFetch(`/api/documents/${d.id}/payments`, { method: "PUT", json: { confirm: true, reason: f.reason } });
        toast.ok("Оплата подтверждена вручную (без суммы) — отмечено в истории");
      } else {
        const amount = Number(String(f.amount).replace(/\s/g, "").replace(",", "."));
        if (!(amount > 0)) throw new Error("Укажите сумму оплаты");
        if (target === "partial" && rem > 0 && amount >= rem) throw new Error(`Частичная оплата должна быть меньше остатка ${fmtMoney(rem)}. Для полной оплаты выберите «Оплачено».`);
        await apiFetch(`/api/documents/${d.id}/payments`, { method: "POST", json: { amount: String(amount), paid_at: f.paid_at, method: f.method, reference: f.reference, note: f.note } });
        const left = Math.max(0, rem - amount);
        toast.ok(left > 0 ? `Оплата ${fmtMoney(amount)} отмечена. Остаток: ${fmtMoney(left)}` : `Оплата ${fmtMoney(amount)} отмечена — счёт оплачен`);
      }
      setTarget(null);
      onChange();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }

  const amountNum = Number(String(f.amount).replace(/\s/g, "").replace(",", ".")) || 0;
  return (
    <>
      <div className={cx("inline-flex overflow-hidden rounded-md border border-line", compact && "text-xs")} role="group" aria-label="Оплата">
        {STATES.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-label={s.label}
            disabled={!canEdit}
            title={!canEdit ? "Нет прав на отметку оплаты" : s.id === cur && s.id !== "partial" ? "Текущий статус" : undefined}
            onClick={() => (s.id === cur && s.id !== "partial" ? null : open(s.id))}
            className={cx("whitespace-nowrap border-l first:border-l-0", compact ? "h-7 px-1.5" : "h-8 px-2.5 text-sm", s.id === cur ? s.on : `bg-white ${s.off}`, !canEdit && "cursor-default opacity-80")}
          >
            {compact && s.id === "unpaid" ? "Не опл." : s.label}
          </button>
        ))}
      </div>
      <Modal open={Boolean(target)} onClose={() => setTarget(null)} title={target === "unpaid" ? "Отметить как не оплачено" : target === "partial" ? "Частичная оплата" : "Оплачено"}>
        <div className="space-y-3 text-sm">
          <p className="text-muted">
            Сумма счёта {fmtMoney(d.total)} · получено {fmtMoney(d.paid_amount || 0)} · остаток <b className="text-ink">{fmtMoney(rem)}</b>
          </p>
          {target === "unpaid" ? (
            <>
              <p>Все отмеченные оплаты по счёту будут отменены (они останутся в истории), ручное подтверждение будет снято.</p>
              <Field label="Причина">
                <Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Например: оплата отмечена ошибочно" />
              </Field>
            </>
          ) : manual ? (
            <>
              <p>Счёт будет отмечен оплаченным без суммы — используйте, если деньги получены, но сумму внести нельзя (например, оплата до начала учёта). В истории будет видно, что это ручное подтверждение.</p>
              <Field label="Основание">
                <Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Например: оплачено наличными, подтверждено директором" />
              </Field>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Дата оплаты">
                <Input type="date" value={f.paid_at} onChange={(e) => setF({ ...f, paid_at: e.target.value })} />
              </Field>
              <Field label="Сумма, ₸" hint={amountNum > 0 && rem > 0 ? (amountNum >= rem ? "Счёт будет полностью оплачен" : `Останется оплатить: ${fmtMoney(rem - amountNum)}`) : undefined}>
                <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} autoFocus />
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
              <Field label="№ платёжки / чека">
                <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
              </Field>
              <Field label="Комментарий" className="sm:col-span-2">
                <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
              </Field>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {target === "paid" ? (
              <button type="button" className="text-xs text-accent" onClick={() => setManual(!manual)}>
                {manual ? "← Указать сумму оплаты" : "Сумма неизвестна — подтвердить вручную"}
              </button>
            ) : (
              <span />
            )}
            <span className="flex gap-2">
              <Button variant="ghost" onClick={() => setTarget(null)}>
                Отмена
              </Button>
              <Button variant={target === "unpaid" ? "danger" : "primary"} loading={busy} onClick={submit}>
                {target === "unpaid" ? "Снять оплату" : "Отметить"}
              </Button>
            </span>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** Payments of a document. Never deleted: a wrong one is cancelled with a reason and stays in the list. */
export function PaymentsList({ payments, onChange, canEdit }: { payments: Payment[]; onChange: () => void; canEdit: boolean }) {
  const toast = useToast();
  const [cancel, setCancel] = useState<Payment | null>(null);
  const [reason, setReason] = useState("");
  if (!payments.length) return <p className="px-4 pb-4 text-xs text-muted">Оплат пока нет.</p>;
  return (
    <>
      <ul className="divide-y divide-line text-sm">
        {payments.map((p) => (
          <li key={p.id} className={cx("flex items-center justify-between gap-2 px-4 py-2", p.cancelled_at && "opacity-50")}>
            <span>
              <b className={p.cancelled_at ? "line-through" : ""}>{p.kind === "refund" ? "−" : ""}{fmtMoney(p.amount)}</b> · {fmtDate(p.paid_at)}
              {p.method && <span className="text-muted"> · {PAY_METHODS[p.method] || p.method}</span>}
              {p.reference && <span className="text-muted"> · №{p.reference}</span>}
              {p.note && <span className="block text-xs text-muted">{p.note}</span>}
              {p.cancelled_at && <span className="block text-xs text-red-700">Отменён: {p.cancel_reason}</span>}
            </span>
            {canEdit && !p.cancelled_at && (
              <Button size="sm" variant="ghost" onClick={() => { setCancel(p); setReason(""); }}>
                Отменить
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Modal open={Boolean(cancel)} onClose={() => setCancel(null)} title="Отменить оплату">
        <div className="space-y-3 text-sm">
          <p>Оплата {cancel && fmtMoney(cancel.amount)} останется в истории с пометкой «отменена».</p>
          <Field label="Причина">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCancel(null)}>
              Назад
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await apiFetch(`/api/payments/${cancel!.id}`, { method: "PATCH", json: { cancel_reason: reason } });
                  toast.ok("Оплата отменена");
                  setCancel(null);
                  onChange();
                } catch (e) {
                  toast.err(e);
                }
              }}
            >
              Отменить оплату
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function PaymentCard({ d, payments, onChange, canEdit }: { d: PayDoc; payments: Payment[]; onChange: () => void; canEdit: boolean }) {
  if (!payTracked(d)) return null;
  return (
    <Card title="Оплата">
      <div className="space-y-2 p-4">
        <PaymentSwitch d={d} onChange={onChange} canEdit={canEdit} />
        <p className="text-xs text-muted">
          Получено {fmtMoney(d.paid_amount || 0)} из {fmtMoney(d.total)} · остаток {fmtMoney(remainderOf(d))}
          {d.manual_paid_reason && <span className="block text-amber-800">Подтверждено вручную без суммы: {d.manual_paid_reason}</span>}
        </p>
      </div>
      <PaymentsList payments={payments} onChange={onChange} canEdit={canEdit} />
    </Card>
  );
}
