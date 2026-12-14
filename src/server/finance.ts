/**
 * Payments are registered separately from documents. A document's payment status is always
 * derived from its payments (or from an explicit manual confirmation with a reason).
 */
import { z } from "zod";
import type { PoolClient } from "pg";
import { q, q1, tx } from "./db";
import { audit, docEvent } from "./audit";
import { HttpError, bad, notFound } from "./http";
import { isIsoDate, todayAlmaty } from "./dates";
import { orderEvent } from "./orders";

const amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).replace(/\s/g, "").replace(",", "."))
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, "Сумма должна быть больше 0 (до 2 знаков)");

export const METHODS = ["", "cash", "card", "transfer", "kaspi", "other"] as const;

export const paymentSchema = z.object({
  document_id: z.string().uuid().nullable().optional(),
  order_id: z.string().uuid().nullable().optional(),
  company_id: z.string().uuid().nullable().optional(),
  kind: z.enum(["incoming", "refund"]).default("incoming"),
  amount,
  paid_at: z.string().refine(isIsoDate, "Некорректная дата").default(() => todayAlmaty()),
  method: z.enum(METHODS).default(""),
  reference: z.string().trim().max(100).default(""),
  note: z.string().trim().max(1000).default(""),
});

/** Status of an invoice from the money actually received. Pure — unit tested. */
export function derivePaymentStatus(total: string | number, paid: string | number, manual: boolean): "unpaid" | "partial" | "paid" | "overpaid" {
  const t = Math.round(Number(total) * 100);
  const p = Math.round(Number(paid) * 100);
  if (p > t && t > 0) return "overpaid";
  if (t > 0 && p >= t) return "paid";
  if (manual) return "paid";
  if (p > 0) return "partial";
  return "unpaid";
}

/** Recalculate paid amount + payment status of one document from its payments. */
export async function recalcDocument(docId: string, c: PoolClient, userId?: string | null) {
  const d = await q1<{ id: string; doc_type: string; status: string; total: string; payment_status: string; manual_paid_reason: string | null }>(
    "SELECT id, doc_type, status, total::text, payment_status, manual_paid_reason FROM documents WHERE id=$1 FOR UPDATE",
    [docId],
    c,
  );
  if (!d) return;
  const s = await q1<{ paid: string }>(
    "SELECT coalesce(sum(CASE WHEN kind='incoming' THEN amount ELSE -amount END),0)::text paid FROM payments WHERE document_id=$1 AND cancelled_at IS NULL",
    [docId],
    c,
  );
  const paid = s?.paid || "0";
  if (d.doc_type !== "invoice") {
    await q("UPDATE documents SET paid_amount=$2, updated_at=now() WHERE id=$1", [docId, paid], c);
    return;
  }
  const ps = derivePaymentStatus(d.total, paid, Boolean(d.manual_paid_reason));
  let status = d.status;
  if (["created", "sent", "awaiting_payment"].includes(d.status) && (ps === "paid" || ps === "overpaid")) status = "paid";
  if (d.status === "paid" && (ps === "unpaid" || ps === "partial")) status = "awaiting_payment";
  await q("UPDATE documents SET paid_amount=$2, payment_status=$3, status=$4, updated_at=now() WHERE id=$1", [docId, paid, ps, status], c);
  if (ps !== d.payment_status || status !== d.status) {
    await docEvent(docId, userId, "payment_status", { from: d.payment_status, to: ps, paid, status }, c);
  }
}

export async function registerPayment(raw: unknown, userId: string) {
  const p = paymentSchema.parse(raw);
  if (!p.document_id && !p.order_id) throw bad("Укажите документ или заказ");
  return tx(async (c) => {
    let companyId = p.company_id ?? null;
    let orderId = p.order_id ?? null;
    let counterpartyId: string | null = null;
    if (p.document_id) {
      const d = await q1<{ company_id: string; order_id: string | null; client_id: string | null; status: string; doc_type: string }>(
        "SELECT company_id, order_id, client_id, status, doc_type FROM documents WHERE id=$1",
        [p.document_id],
        c,
      );
      if (!d) throw notFound("Документ не найден");
      if (d.status === "draft") throw bad("Сначала сформируйте документ");
      if (d.status === "cancelled" && p.kind === "incoming") throw bad("Документ отменён — оплату по нему зарегистрировать нельзя");
      if (orderId && d.order_id && orderId !== d.order_id) throw bad("Документ привязан к другому заказу");
      companyId = d.company_id;
      orderId = d.order_id;
      counterpartyId = d.client_id;
    } else if (orderId) {
      const o = await q1<{ company_id: string | null; client_id: string | null; status: string }>("SELECT company_id, client_id, status FROM orders WHERE id=$1", [orderId], c);
      if (!o) throw notFound("Заказ не найден");
      if (o.company_id && companyId && o.company_id !== companyId) throw bad("Компания платежа не совпадает с компанией заказа");
      companyId = companyId ?? o.company_id;
      counterpartyId = o.client_id;
    }
    if (!companyId) throw bad("Выберите компанию (юр. лицо), на счёт которой поступили деньги");
    if (p.kind === "refund") {
      const bal = await q1<{ v: string }>(
        `SELECT coalesce(sum(CASE WHEN kind='incoming' THEN amount ELSE -amount END),0)::text v FROM payments
         WHERE cancelled_at IS NULL AND ${p.document_id ? "document_id=$1" : "order_id=$1"}`,
        [p.document_id ?? orderId],
        c,
      );
      if (Number(p.amount) > Number(bal?.v || 0) + 1e-9) throw bad("Возврат больше полученной суммы");
    }
    const row = await q1<{ id: string }>(
      `INSERT INTO payments(company_id, document_id, order_id, counterparty_id, kind, amount, paid_at, method, reference, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [companyId, p.document_id ?? null, orderId, counterpartyId, p.kind, p.amount, p.paid_at, p.method, p.reference, p.note, userId],
      c,
    );
    if (p.document_id) {
      await docEvent(p.document_id, userId, p.kind === "refund" ? "payment.refund" : "payment.add", { payment_id: row!.id, amount: p.amount, paid_at: p.paid_at }, c);
      await recalcDocument(p.document_id, c, userId);
    }
    if (orderId) await orderEvent(orderId, userId, p.kind === "refund" ? "payment.refund" : "payment.add", { payment_id: row!.id, amount: p.amount }, c);
    await audit(userId, p.kind === "refund" ? "payment.refund" : "payment.create", "payment", row!.id, { amount: p.amount, document_id: p.document_id, order_id: orderId }, c);
    return { id: row!.id };
  });
}

/** Payments are never deleted: a wrong one is cancelled with a reason and stays in history. */
export async function cancelPayment(id: string, reason: string, userId: string) {
  if (!reason.trim()) throw bad("Укажите причину отмены платежа");
  return tx(async (c) => {
    const p = await q1<{ id: string; document_id: string | null; order_id: string | null; cancelled_at: string | null; amount: string }>(
      "SELECT id, document_id, order_id, cancelled_at, amount::text FROM payments WHERE id=$1 FOR UPDATE",
      [id],
      c,
    );
    if (!p) throw notFound("Платёж не найден");
    if (p.cancelled_at) throw new HttpError(409, "Платёж уже отменён");
    await q("UPDATE payments SET cancelled_at=now(), cancel_reason=$2 WHERE id=$1", [id, reason.trim()], c);
    if (p.document_id) {
      await docEvent(p.document_id, userId, "payment.cancel", { payment_id: id, amount: p.amount, reason }, c);
      await recalcDocument(p.document_id, c, userId);
    }
    if (p.order_id) await orderEvent(p.order_id, userId, "payment.cancel", { payment_id: id, amount: p.amount, reason }, c);
    await audit(userId, "payment.cancel", "payment", id, { reason }, c);
    return { ok: true };
  });
}

export async function listPayments(filter: { document_id?: string; order_id?: string }) {
  const where = filter.document_id ? "p.document_id=$1" : "p.order_id=$1";
  return q(
    `SELECT p.id, p.kind, p.amount::text, p.paid_at, p.method, p.reference, p.note, p.cancelled_at, p.cancel_reason, p.created_at,
            p.document_id, d.number AS document_number, d.doc_type, u.name AS user_name
     FROM payments p LEFT JOIN documents d ON d.id=p.document_id LEFT JOIN users u ON u.id=p.created_by
     WHERE ${where} ORDER BY p.paid_at DESC, p.created_at DESC`,
    [filter.document_id ?? filter.order_id],
  );
}

/**
 * Manual confirmation "paid" without a registered payment (e.g. paid before the system existed).
 * Requires a reason; it is recorded in history and can be withdrawn.
 */
export async function setManualPaid(docId: string, confirm: boolean, reason: string, userId: string) {
  if (confirm && !reason.trim()) throw bad("Укажите причину ручного подтверждения оплаты");
  return tx(async (c) => {
    const d = await q1<{ doc_type: string; status: string }>("SELECT doc_type, status FROM documents WHERE id=$1", [docId], c);
    if (!d) throw notFound("Документ не найден");
    if (d.doc_type !== "invoice") throw bad("Оплата отслеживается только для счетов на оплату");
    if (d.status === "draft" || d.status === "cancelled") throw bad("Документ в статусе черновик/отменён");
    await q(
      "UPDATE documents SET manual_paid_reason=$2, manual_paid_at=CASE WHEN $2::text IS NULL THEN NULL ELSE now() END WHERE id=$1",
      [docId, confirm ? reason.trim() : null],
      c,
    );
    await docEvent(docId, userId, confirm ? "payment.manual_confirm" : "payment.manual_withdraw", { reason }, c);
    await audit(userId, confirm ? "document.manual_paid" : "document.manual_paid_withdraw", "document", docId, { reason }, c);
    await recalcDocument(docId, c, userId);
    return { ok: true };
  });
}

/** SQL for the status users see: payment-derived statuses and "overdue" are computed, never stored stale. */
export const EFFECTIVE_STATUS_SQL = `CASE
  WHEN d.status IN ('draft','cancelled','archived') THEN d.status
  WHEN d.doc_type='invoice' AND d.payment_status IN ('paid','overpaid') THEN 'paid'
  WHEN d.doc_type='invoice' AND d.due_date IS NOT NULL AND d.due_date < (now() AT TIME ZONE 'Asia/Almaty')::date THEN 'overdue'
  WHEN d.doc_type='invoice' AND d.payment_status='partial' THEN 'partial'
  ELSE d.status END`;
