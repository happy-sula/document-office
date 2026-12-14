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

const amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).replace(/\s/g, "").replace(",", "."))
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, "Сумма должна быть больше 0 (до 2 знаков)");

export const METHODS = ["", "cash", "card", "transfer", "kaspi", "other"] as const;

export const paymentSchema = z.object({
  document_id: z.string().uuid(),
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
  return tx(async (c) => {
    const d = await q1<{ company_id: string; status: string; doc_type: string }>("SELECT company_id, status, doc_type FROM documents WHERE id=$1 FOR UPDATE", [p.document_id], c);
    if (!d) throw notFound("Документ не найден");
    if (d.status === "draft") throw bad("Сначала сформируйте документ");
    if (d.status === "cancelled" && p.kind === "incoming") throw bad("Документ отменён — оплату по нему отметить нельзя");
    if (p.kind === "refund") {
      const bal = await q1<{ v: string }>(
        "SELECT coalesce(sum(CASE WHEN kind='incoming' THEN amount ELSE -amount END),0)::text v FROM payments WHERE cancelled_at IS NULL AND document_id=$1",
        [p.document_id],
        c,
      );
      if (Number(p.amount) > Number(bal?.v || 0) + 1e-9) throw bad("Возврат больше полученной суммы");
    }
    // protection against a double click: the same payment within a minute is not registered twice
    const dup = await q1<{ id: string }>(
      "SELECT id FROM payments WHERE document_id=$1 AND kind=$2 AND amount=$3 AND paid_at=$4 AND cancelled_at IS NULL AND created_at > now() - interval '1 minute'",
      [p.document_id, p.kind, p.amount, p.paid_at],
      c,
    );
    if (dup) throw new HttpError(409, "Такая оплата уже отмечена только что");
    const row = await q1<{ id: string }>(
      `INSERT INTO payments(company_id, document_id, kind, amount, paid_at, method, reference, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [d.company_id, p.document_id, p.kind, p.amount, p.paid_at, p.method, p.reference, p.note, userId],
      c,
    );
    await docEvent(p.document_id, userId, p.kind === "refund" ? "payment.refund" : "payment.add", { payment_id: row!.id, amount: p.amount, paid_at: p.paid_at }, c);
    await recalcDocument(p.document_id, c, userId);
    await audit(userId, p.kind === "refund" ? "payment.refund" : "payment.create", "payment", row!.id, { amount: p.amount, document_id: p.document_id }, c);
    return { id: row!.id };
  });
}

/** Payments are never deleted: a wrong one is cancelled with a reason and stays in history. */
export async function cancelPayment(id: string, reason: string, userId: string) {
  if (!reason.trim()) throw bad("Укажите причину отмены платежа");
  return tx(async (c) => {
    const p = await q1<{ id: string; document_id: string | null; cancelled_at: string | null; amount: string }>(
      "SELECT id, document_id, cancelled_at, amount::text FROM payments WHERE id=$1 FOR UPDATE",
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
    await audit(userId, "payment.cancel", "payment", id, { reason }, c);
    return { ok: true };
  });
}

export async function listPayments(filter: { document_id: string }) {
  const where = "p.document_id=$1";
  return q(
    `SELECT p.id, p.kind, p.amount::text, p.paid_at, p.method, p.reference, p.note, p.cancelled_at, p.cancel_reason, p.created_at,
            p.document_id, d.number AS document_number, d.doc_type, u.name AS user_name
     FROM payments p LEFT JOIN documents d ON d.id=p.document_id LEFT JOIN users u ON u.id=p.created_by
     WHERE ${where} ORDER BY p.paid_at DESC, p.created_at DESC`,
    [filter.document_id],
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

/** "Не оплачено": cancels every active payment of the document (with a reason) and withdraws a manual confirmation. */
export async function resetPayments(docId: string, reason: string, userId: string) {
  if (!reason.trim()) throw bad("Укажите причину снятия оплаты");
  return tx(async (c) => {
    const d = await q1<{ doc_type: string }>("SELECT doc_type FROM documents WHERE id=$1 FOR UPDATE", [docId], c);
    if (!d) throw notFound("Документ не найден");
    const cancelled = await q<{ id: string; amount: string }>(
      "UPDATE payments SET cancelled_at=now(), cancel_reason=$2 WHERE document_id=$1 AND cancelled_at IS NULL RETURNING id, amount::text",
      [docId, reason.trim()],
      c,
    );
    await q("UPDATE documents SET manual_paid_reason=NULL, manual_paid_at=NULL WHERE id=$1", [docId], c);
    await docEvent(docId, userId, "payment.reset", { reason, cancelled: cancelled.length }, c);
    await audit(userId, "document.payment_reset", "document", docId, { reason, payments: cancelled.map((p) => p.id) }, c);
    await recalcDocument(docId, c, userId);
    return { ok: true, cancelled: cancelled.length };
  });
}
