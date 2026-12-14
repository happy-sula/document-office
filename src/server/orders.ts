import { z } from "zod";
import type { PoolClient } from "pg";
import { q, q1, tx, type Queryable } from "./db";
import { audit, docEvent } from "./audit";
import { HttpError, bad, notFound } from "./http";
import { isIsoDate, todayAlmaty } from "./dates";
import { saveFile } from "./storage";

export const ORDER_STATUSES = [
  { id: "new", label: "Новый" },
  { id: "pricing", label: "Расчёт стоимости" },
  { id: "awaiting_payment", label: "Ожидает оплаты" },
  { id: "paid", label: "Оплачен / предоплачен" },
  { id: "production", label: "В производстве" },
  { id: "review", label: "На проверке" },
  { id: "ready", label: "Готов" },
  { id: "delivered", label: "Передан клиенту" },
  { id: "closed", label: "Закрыт" },
  { id: "cancelled", label: "Отменён" },
] as const;
const ORDER_STATUS_IDS = ORDER_STATUSES.map((s) => s.id) as unknown as [string, ...string[]];

export const EXPENSE_CATEGORIES = ["contractor", "materials", "delivery", "courier", "packaging", "commission", "additional", "other"] as const;

const money = (positive: boolean) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).replace(/\s/g, "").replace(",", "."))
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && (!positive || Number(v) > 0), positive ? "Сумма должна быть больше 0" : "Некорректная сумма");

const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isIsoDate(v), "Некорректная дата");

export const orderSchema = z.object({
  title: z.string().trim().min(1, "Укажите название заказа").max(300),
  business_id: z.string().uuid("Выберите направление бизнеса"),
  company_id: z.string().uuid().nullable().optional(),
  client_id: z.string().uuid().nullable().optional(),
  client_name: z.string().trim().max(500).default(""),
  number: z.string().trim().max(40).optional().default(""),
  order_date: z.string().refine(isIsoDate, "Некорректная дата").default(() => todayAlmaty()),
  due_date: optDate,
  description: z.string().max(10000).default(""),
  sale_amount: money(false).default("0"),
  status: z.enum(ORDER_STATUS_IDS).default("new"),
});

export async function orderEvent(orderId: string, userId: string | null | undefined, action: string, details: Record<string, unknown> = {}, c?: Queryable) {
  await q("INSERT INTO order_events(order_id, user_id, action, details) VALUES ($1,$2,$3,$4)", [orderId, userId ?? null, action, details], c);
}

/** Financial result of an order. Pure: used by the card, the list and the tests. */
export function orderFinance(o: {
  sale_amount: string | number;
  discounts: string | number;
  extras: string | number;
  received: string | number;
  actual_cost: string | number;
  planned_cost: string | number;
  unpaid_cost: string | number;
}) {
  const c = (v: string | number) => Math.round(Number(v || 0) * 100);
  const revenue = c(o.sale_amount) - c(o.discounts) + c(o.extras);
  const actual = c(o.actual_cost);
  const planned = c(o.planned_cost);
  const received = c(o.received);
  const unpaid = c(o.unpaid_cost);
  const out = (v: number) => (v / 100).toFixed(2);
  const grossProfit = revenue - actual;
  return {
    revenue: out(revenue), // выручка = продажа − скидки + доп. поступления
    cost: out(actual), // себестоимость = фактические расходы
    gross_profit: out(grossProfit), // валовая (фактическая) прибыль
    planned_cost: out(planned),
    planned_profit: out(revenue - planned),
    margin: revenue > 0 ? ((grossProfit / revenue) * 100).toFixed(1) : null, // рентабельность продаж, %
    received: out(received), // получено денег (за вычетом возвратов)
    client_balance: out(revenue - received), // остаток оплаты клиента (<0 — переплата)
    unpaid_expenses: out(unpaid),
    cash_result: out(received - (actual - unpaid)), // денежный результат: получено − оплаченные расходы
  };
}

const AGG_SQL = `
  (SELECT coalesce(sum(amount),0) FROM order_adjustments a WHERE a.order_id=o.id AND a.kind='discount' AND a.cancelled_at IS NULL)::text AS discounts,
  (SELECT coalesce(sum(amount),0) FROM order_adjustments a WHERE a.order_id=o.id AND a.kind='extra' AND a.cancelled_at IS NULL)::text AS extras,
  (SELECT coalesce(sum(CASE WHEN p.kind='incoming' THEN p.amount ELSE -p.amount END),0) FROM payments p WHERE p.order_id=o.id AND p.cancelled_at IS NULL)::text AS received,
  (SELECT coalesce(sum(amount),0) FROM order_expenses e WHERE e.order_id=o.id AND e.kind='actual' AND e.cancelled_at IS NULL)::text AS actual_cost,
  (SELECT coalesce(sum(amount),0) FROM order_expenses e WHERE e.order_id=o.id AND e.kind='planned' AND e.cancelled_at IS NULL)::text AS planned_cost,
  (SELECT coalesce(sum(amount),0) FROM order_expenses e WHERE e.order_id=o.id AND e.kind='actual' AND e.payment_status='unpaid' AND e.cancelled_at IS NULL)::text AS unpaid_cost`;

type OrderAgg = { sale_amount: string; discounts: string; extras: string; received: string; actual_cost: string; planned_cost: string; unpaid_cost: string };

async function nextOrderNumber(businessId: string, c: PoolClient) {
  const b = await q1<{ code: string; next_order_number: number }>("SELECT code, next_order_number FROM businesses WHERE id=$1 FOR UPDATE", [businessId], c);
  if (!b) throw bad("Направление бизнеса не найдено");
  let n = b.next_order_number;
  // skip numbers that are already taken (e.g. entered manually)
  while (await q1("SELECT 1 FROM orders WHERE number=$1", [`${b.code}-${String(n).padStart(4, "0")}`], c)) n++;
  await q("UPDATE businesses SET next_order_number=$2 WHERE id=$1", [businessId, n + 1], c);
  return `${b.code}-${String(n).padStart(4, "0")}`;
}

async function checkRefs(d: z.infer<typeof orderSchema>, c: PoolClient) {
  const b = await q1<{ company_id: string | null; archived: boolean }>("SELECT company_id, archived FROM businesses WHERE id=$1", [d.business_id], c);
  if (!b) throw bad("Направление бизнеса не найдено");
  let clientName = d.client_name;
  if (d.client_id) {
    const cl = await q1<{ name: string }>("SELECT name FROM clients WHERE id=$1", [d.client_id], c);
    if (!cl) throw bad("Клиент не найден");
    clientName = cl.name;
  }
  if (d.company_id && !(await q1("SELECT 1 FROM companies WHERE id=$1", [d.company_id], c))) throw bad("Компания не найдена");
  return { clientName, companyId: d.company_id ?? b.company_id ?? null };
}

export async function createOrder(raw: unknown, userId: string) {
  const d = orderSchema.parse(raw);
  return tx(async (c) => {
    const { clientName, companyId } = await checkRefs(d, c);
    const number = d.number || (await nextOrderNumber(d.business_id, c));
    if (d.number && (await q1("SELECT 1 FROM orders WHERE number=$1", [d.number], c))) throw new HttpError(409, `Заказ с номером ${d.number} уже существует`);
    const row = await q1<{ id: string }>(
      `INSERT INTO orders(number, title, business_id, company_id, client_id, client_name, order_date, due_date, description, sale_amount, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [number, d.title, d.business_id, companyId, d.client_id ?? null, clientName, d.order_date, d.due_date, d.description, d.sale_amount, d.status, userId],
      c,
    );
    await orderEvent(row!.id, userId, "created", { number, status: d.status }, c);
    await audit(userId, "order.create", "order", row!.id, { number }, c);
    return { id: row!.id, number };
  });
}

export async function updateOrder(id: string, raw: unknown, userId: string) {
  const d = orderSchema.parse(raw);
  return tx(async (c) => {
    const cur = await q1<Record<string, unknown> & { status: string; number: string; company_id: string | null }>("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id], c);
    if (!cur) throw notFound("Заказ не найден");
    const { clientName, companyId } = await checkRefs(d, c);
    if (companyId !== cur.company_id) {
      const docs = await q1("SELECT 1 FROM documents WHERE order_id=$1 AND company_id<>$2", [id, companyId], c);
      if (docs) throw bad("К заказу привязаны документы другой компании — сначала отвяжите их");
    }
    const number = d.number || cur.number;
    if (number !== cur.number && (await q1("SELECT 1 FROM orders WHERE number=$1 AND id<>$2", [number, id], c))) throw new HttpError(409, `Номер ${number} уже занят`);
    await q(
      `UPDATE orders SET number=$2, title=$3, business_id=$4, company_id=$5, client_id=$6, client_name=$7, order_date=$8, due_date=$9, description=$10,
         sale_amount=$11, updated_at=now() WHERE id=$1`,
      [id, number, d.title, d.business_id, companyId, d.client_id ?? null, clientName, d.order_date, d.due_date, d.description, d.sale_amount],
      c,
    );
    const changed = Object.fromEntries(
      (["title", "business_id", "company_id", "client_id", "order_date", "due_date", "sale_amount", "number"] as const)
        .filter((k) => String(cur[k] ?? "") !== String((k === "company_id" ? companyId : k === "number" ? number : (d as Record<string, unknown>)[k]) ?? ""))
        .map((k) => [k, { from: cur[k], to: k === "company_id" ? companyId : k === "number" ? number : (d as Record<string, unknown>)[k] }]),
    );
    if (Object.keys(changed).length) await orderEvent(id, userId, "updated", changed, c);
    if (d.status !== cur.status) await changeStatusTx(id, d.status, "", userId, c, cur.status);
    await audit(userId, "order.update", "order", id, {}, c);
    return { id };
  });
}

async function changeStatusTx(id: string, status: string, note: string, userId: string, c: PoolClient, from: string) {
  await q("UPDATE orders SET status=$2, updated_at=now() WHERE id=$1", [id, status], c);
  await orderEvent(id, userId, "status", { from, to: status, note }, c);
}

export async function setOrderStatus(id: string, status: string, note: string, userId: string) {
  if (!(ORDER_STATUS_IDS as readonly string[]).includes(status)) throw bad("Неизвестный статус");
  return tx(async (c) => {
    const cur = await q1<{ status: string }>("SELECT status FROM orders WHERE id=$1 FOR UPDATE", [id], c);
    if (!cur) throw notFound("Заказ не найден");
    if (cur.status === status) return { id };
    if (status === "cancelled" && !note.trim()) throw bad("Укажите причину отмены заказа");
    await changeStatusTx(id, status, note, userId, c, cur.status);
    await audit(userId, "order.status", "order", id, { from: cur.status, to: status }, c);
    return { id };
  });
}

export const listOrdersSchema = z.object({
  q: z.string().max(200).optional(),
  business_id: z.string().uuid().optional(),
  company_id: z.string().uuid().optional(),
  client_id: z.string().uuid().optional(),
  status: z.enum(ORDER_STATUS_IDS).optional(),
  date_from: z.string().refine(isIsoDate).optional(),
  date_to: z.string().refine(isIsoDate).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export async function listOrders(raw: Record<string, string | undefined>) {
  const f = listOrdersSchema.parse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v)));
  const where: string[] = [];
  const p: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    p.push(v);
    where.push(sql.replaceAll("?", `$${p.length}`));
  };
  if (f.business_id) add("o.business_id=?", f.business_id);
  if (f.company_id) add("o.company_id=?", f.company_id);
  if (f.client_id) add("o.client_id=?", f.client_id);
  if (f.status) add("o.status=?", f.status);
  if (f.date_from) add("o.order_date>=?", f.date_from);
  if (f.date_to) add("o.order_date<=?", f.date_to);
  if (f.q) add("(o.number ILIKE ? OR o.title ILIKE ? OR o.client_name ILIKE ?)", `%${f.q.trim()}%`);
  const rows = await q<OrderAgg & Record<string, unknown>>(
    `SELECT o.id, o.number, o.title, o.status, o.order_date, o.due_date, o.client_name, o.client_id, o.sale_amount::text, o.business_id, o.company_id,
            b.name AS business_name, co.short_name AS company_name, ${AGG_SQL}
     FROM orders o JOIN businesses b ON b.id=o.business_id LEFT JOIN companies co ON co.id=o.company_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.order_date DESC, o.created_at DESC LIMIT ${f.limit}`,
    p,
  );
  return rows.map((r) => ({ ...r, finance: orderFinance(r) }));
}

export async function getOrder(id: string) {
  const o = await q1<OrderAgg & Record<string, unknown>>(
    `SELECT o.*, o.sale_amount::text, b.name AS business_name, co.short_name AS company_name, ${AGG_SQL}
     FROM orders o JOIN businesses b ON b.id=o.business_id LEFT JOIN companies co ON co.id=o.company_id WHERE o.id=$1`,
    [id],
  );
  if (!o) throw notFound("Заказ не найден");
  const [expenses, adjustments, documents, payments, events] = await Promise.all([
    q(
      `SELECT e.*, e.amount::text, cl.name AS counterparty_name, f.original_name AS file_name FROM order_expenses e
       LEFT JOIN clients cl ON cl.id=e.counterparty_id LEFT JOIN files f ON f.id=e.file_id WHERE e.order_id=$1 ORDER BY e.expense_date DESC, e.created_at DESC`,
      [id],
    ),
    q("SELECT a.*, a.amount::text FROM order_adjustments a WHERE a.order_id=$1 ORDER BY a.adj_date DESC", [id]),
    q(
      `SELECT d.id, d.doc_type, d.number, d.doc_date, d.status, d.payment_status, d.total::text, d.paid_amount::text, d.title, d.pdf_file_id, co.short_name AS company_name
       FROM documents d JOIN companies co ON co.id=d.company_id WHERE d.order_id=$1 ORDER BY d.doc_date, d.created_at`,
      [id],
    ),
    q(
      `SELECT p.id, p.kind, p.amount::text, p.paid_at, p.method, p.reference, p.note, p.cancelled_at, p.cancel_reason, d.number AS document_number, d.id AS document_id
       FROM payments p LEFT JOIN documents d ON d.id=p.document_id WHERE p.order_id=$1 ORDER BY p.paid_at DESC, p.created_at DESC`,
      [id],
    ),
    q("SELECT e.*, u.name AS user_name FROM order_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.order_id=$1 ORDER BY e.at DESC, e.id DESC LIMIT 300", [id]),
  ]);
  return { ...o, finance: orderFinance(o), expenses, adjustments, documents, payments, events };
}

// ---------- expenses ----------
export const expenseSchema = z.object({
  kind: z.enum(["planned", "actual"]).default("actual"),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: money(true),
  expense_date: z.string().refine(isIsoDate, "Некорректная дата").default(() => todayAlmaty()),
  counterparty_id: z.string().uuid().nullable().optional(),
  payee: z.string().trim().max(300).default(""),
  description: z.string().trim().max(2000).default(""),
  payment_method: z.enum(["", "cash", "card", "transfer", "kaspi", "other"]).default(""),
  payment_status: z.enum(["unpaid", "paid"]).default("unpaid"),
  paid_at: optDate,
});

export async function addExpense(orderId: string, raw: unknown, userId: string) {
  const d = expenseSchema.parse(raw);
  return tx(async (c) => {
    if (!(await q1("SELECT 1 FROM orders WHERE id=$1", [orderId], c))) throw notFound("Заказ не найден");
    if (d.kind === "planned" && d.payment_status === "paid") throw bad("Запланированный расход не может быть оплачен — переведите его в фактический");
    const row = await q1<{ id: string }>(
      `INSERT INTO order_expenses(order_id, kind, category, amount, expense_date, counterparty_id, payee, description, payment_method, payment_status, paid_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [orderId, d.kind, d.category, d.amount, d.expense_date, d.counterparty_id ?? null, d.payee, d.description, d.payment_method, d.payment_status, d.payment_status === "paid" ? d.paid_at || d.expense_date : null, userId],
      c,
    );
    await orderEvent(orderId, userId, "expense.add", { expense_id: row!.id, amount: d.amount, kind: d.kind, category: d.category }, c);
    await audit(userId, "expense.create", "expense", row!.id, { order_id: orderId, amount: d.amount }, c);
    return { id: row!.id };
  });
}

export async function updateExpense(orderId: string, expenseId: string, raw: unknown, userId: string) {
  const d = expenseSchema.parse(raw);
  return tx(async (c) => {
    const cur = await q1<{ cancelled_at: string | null; amount: string; kind: string; payment_status: string }>(
      "SELECT cancelled_at, amount::text, kind, payment_status FROM order_expenses WHERE id=$1 AND order_id=$2 FOR UPDATE",
      [expenseId, orderId],
      c,
    );
    if (!cur) throw notFound("Расход не найден");
    if (cur.cancelled_at) throw bad("Расход отменён");
    if (d.kind === "planned" && d.payment_status === "paid") throw bad("Запланированный расход не может быть оплачен — переведите его в фактический");
    await q(
      `UPDATE order_expenses SET kind=$3, category=$4, amount=$5, expense_date=$6, counterparty_id=$7, payee=$8, description=$9, payment_method=$10,
        payment_status=$11, paid_at=$12, updated_at=now() WHERE id=$1 AND order_id=$2`,
      [expenseId, orderId, d.kind, d.category, d.amount, d.expense_date, d.counterparty_id ?? null, d.payee, d.description, d.payment_method, d.payment_status, d.payment_status === "paid" ? d.paid_at || d.expense_date : null],
      c,
    );
    await orderEvent(orderId, userId, "expense.update", { expense_id: expenseId, from: cur, to: { amount: d.amount, kind: d.kind, payment_status: d.payment_status } }, c);
    await audit(userId, "expense.update", "expense", expenseId, {}, c);
    return { id: expenseId };
  });
}

export async function cancelExpense(orderId: string, expenseId: string, reason: string, userId: string) {
  if (!reason.trim()) throw bad("Укажите причину отмены расхода");
  return tx(async (c) => {
    const cur = await q1<{ cancelled_at: string | null; amount: string }>("SELECT cancelled_at, amount::text FROM order_expenses WHERE id=$1 AND order_id=$2 FOR UPDATE", [expenseId, orderId], c);
    if (!cur) throw notFound("Расход не найден");
    if (cur.cancelled_at) throw new HttpError(409, "Расход уже отменён");
    await q("UPDATE order_expenses SET cancelled_at=now(), cancel_reason=$3 WHERE id=$1 AND order_id=$2", [expenseId, orderId, reason.trim()], c);
    await orderEvent(orderId, userId, "expense.cancel", { expense_id: expenseId, amount: cur.amount, reason }, c);
    await audit(userId, "expense.cancel", "expense", expenseId, { reason }, c);
    return { ok: true };
  });
}

export async function attachExpenseFile(orderId: string, expenseId: string, file: File, userId: string) {
  if (file.size > 8 * 1024 * 1024) throw bad("Файл больше 8 МБ");
  return tx(async (c) => {
    const cur = await q1("SELECT 1 FROM order_expenses WHERE id=$1 AND order_id=$2 FOR UPDATE", [expenseId, orderId], c);
    if (!cur) throw notFound("Расход не найден");
    const f = await saveFile(Buffer.from(await file.arrayBuffer()), file.name || "чек", file.type || "application/octet-stream", c);
    await q("UPDATE order_expenses SET file_id=$3, updated_at=now() WHERE id=$1 AND order_id=$2", [expenseId, orderId, f.id], c);
    await orderEvent(orderId, userId, "expense.file", { expense_id: expenseId, file_id: f.id, name: file.name }, c);
    return { file_id: f.id };
  });
}

// ---------- discounts / extra income ----------
export const adjustmentSchema = z.object({
  kind: z.enum(["discount", "extra"]),
  amount: money(true),
  adj_date: z.string().refine(isIsoDate).default(() => todayAlmaty()),
  note: z.string().trim().max(1000).default(""),
});

export async function addAdjustment(orderId: string, raw: unknown, userId: string) {
  const d = adjustmentSchema.parse(raw);
  return tx(async (c) => {
    if (!(await q1("SELECT 1 FROM orders WHERE id=$1", [orderId], c))) throw notFound("Заказ не найден");
    const row = await q1<{ id: string }>(
      "INSERT INTO order_adjustments(order_id, kind, amount, adj_date, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      [orderId, d.kind, d.amount, d.adj_date, d.note, userId],
      c,
    );
    await orderEvent(orderId, userId, `${d.kind}.add`, { amount: d.amount, note: d.note }, c);
    return { id: row!.id };
  });
}

export async function cancelAdjustment(orderId: string, adjId: string, reason: string, userId: string) {
  if (!reason.trim()) throw bad("Укажите причину");
  return tx(async (c) => {
    const r = await q1<{ cancelled_at: string | null; kind: string; amount: string }>("SELECT cancelled_at, kind, amount::text FROM order_adjustments WHERE id=$1 AND order_id=$2 FOR UPDATE", [adjId, orderId], c);
    if (!r) throw notFound();
    if (r.cancelled_at) throw new HttpError(409, "Уже отменено");
    await q("UPDATE order_adjustments SET cancelled_at=now(), cancel_reason=$2 WHERE id=$1", [adjId, reason.trim()], c);
    await orderEvent(orderId, userId, `${r.kind}.cancel`, { amount: r.amount, reason }, c);
    return { ok: true };
  });
}

// ---------- order ↔ documents ----------
/**
 * Link a document to an order. A document belongs to at most one order (single column);
 * moving it to another order requires unlinking first. Company and client must match.
 */
export async function linkDocument(orderId: string, documentId: string, userId: string) {
  return tx(async (c) => {
    const o = await q1<{ company_id: string | null; client_id: string | null; status: string }>("SELECT company_id, client_id, status FROM orders WHERE id=$1 FOR UPDATE", [orderId], c);
    if (!o) throw notFound("Заказ не найден");
    const d = await q1<{ order_id: string | null; company_id: string; client_id: string | null; status: string; number: string }>(
      "SELECT order_id, company_id, client_id, status, number FROM documents WHERE id=$1 FOR UPDATE",
      [documentId],
      c,
    );
    if (!d) throw notFound("Документ не найден");
    if (d.order_id === orderId) return { ok: true };
    if (d.order_id) {
      const other = await q1<{ number: string }>("SELECT number FROM orders WHERE id=$1", [d.order_id], c);
      throw new HttpError(409, `Документ уже привязан к заказу ${other?.number ?? ""}. Сначала отвяжите его там.`);
    }
    if (o.company_id && d.company_id !== o.company_id) throw bad("Документ выписан другой компанией (юр. лицом), чем заказ");
    if (o.client_id && d.client_id && o.client_id !== d.client_id) throw bad("Документ выписан другому клиенту");
    if (!o.company_id) await q("UPDATE orders SET company_id=$2 WHERE id=$1", [orderId, d.company_id], c);
    await q("UPDATE documents SET order_id=$2, updated_at=now() WHERE id=$1", [documentId, orderId], c);
    // payments already registered on this document now count for the order as well
    await q("UPDATE payments SET order_id=$2 WHERE document_id=$1 AND order_id IS NULL", [documentId, orderId], c);
    await orderEvent(orderId, userId, "document.link", { document_id: documentId, number: d.number }, c);
    await docEvent(documentId, userId, "order.link", { order_id: orderId }, c);
    await audit(userId, "order.link_document", "order", orderId, { document_id: documentId }, c);
    return { ok: true };
  });
}

export async function unlinkDocument(orderId: string, documentId: string, userId: string) {
  return tx(async (c) => {
    const d = await q1<{ order_id: string | null; number: string }>("SELECT order_id, number FROM documents WHERE id=$1 FOR UPDATE", [documentId], c);
    if (!d || d.order_id !== orderId) throw notFound("Документ не привязан к этому заказу");
    await q("UPDATE documents SET order_id=NULL, updated_at=now() WHERE id=$1", [documentId], c);
    await q("UPDATE payments SET order_id=NULL WHERE document_id=$1 AND order_id=$2", [documentId, orderId], c);
    await orderEvent(orderId, userId, "document.unlink", { document_id: documentId, number: d.number }, c);
    await docEvent(documentId, userId, "order.unlink", { order_id: orderId }, c);
    await audit(userId, "order.unlink_document", "order", orderId, { document_id: documentId }, c);
    return { ok: true };
  });
}

// ---------- business directions ----------
export const businessSchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, "Код: 1–6 латинских букв/цифр"),
  company_id: z.string().uuid().nullable().optional(),
  archived: z.boolean().optional().default(false),
});

export async function listBusinesses() {
  return q("SELECT b.*, co.short_name AS company_name FROM businesses b LEFT JOIN companies co ON co.id=b.company_id ORDER BY b.archived, b.created_at");
}

export async function saveBusiness(id: string | null, raw: unknown, userId: string) {
  const d = businessSchema.parse(raw);
  const row = id
    ? await q1<{ id: string }>("UPDATE businesses SET name=$2, code=$3, company_id=$4, archived=$5 WHERE id=$1 RETURNING id", [id, d.name, d.code, d.company_id ?? null, d.archived])
    : await q1<{ id: string }>("INSERT INTO businesses(name, code, company_id) VALUES ($1,$2,$3) RETURNING id", [d.name, d.code, d.company_id ?? null]);
  if (!row) throw notFound();
  await audit(userId, id ? "business.update" : "business.create", "business", row.id, d);
  return row;
}
