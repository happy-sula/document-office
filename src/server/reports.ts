/**
 * Financial dashboard. Figures are always grouped by legal entity (company) and by business direction —
 * different entities/directions are never summed into one number.
 */
import { z } from "zod";
import { q } from "./db";
import { isIsoDate } from "./dates";
import { orderFinance } from "./orders";

export const reportSchema = z.object({
  date_from: z.string().refine(isIsoDate).optional(),
  date_to: z.string().refine(isIsoDate).optional(),
  company_id: z.string().uuid().optional(),
  business_id: z.string().uuid().optional(),
  client_id: z.string().uuid().optional(),
  status: z.string().max(30).optional(),
});

export async function financeReport(raw: Record<string, string | undefined>) {
  const f = reportSchema.parse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v)));
  const from = f.date_from ?? "1900-01-01";
  const to = f.date_to ?? "2999-12-31";

  // ---- legal entities: invoices, money received, receivables ----
  const docWhere = ["d.doc_type='invoice'", "d.status NOT IN ('draft','cancelled')"];
  const dp: unknown[] = [from, to];
  if (f.company_id) docWhere.push(`d.company_id=$${dp.push(f.company_id)}`);
  if (f.client_id) docWhere.push(`d.client_id=$${dp.push(f.client_id)}`);
  if (f.business_id) docWhere.push(`d.order_id IN (SELECT id FROM orders WHERE business_id=$${dp.push(f.business_id)})`);
  const companies = await q<Record<string, string>>(
    `SELECT co.id, co.short_name AS name,
       coalesce(sum(d.total) FILTER (WHERE d.doc_date BETWEEN $1::date AND $2::date),0)::text AS invoiced,
       count(d.id) FILTER (WHERE d.doc_date BETWEEN $1::date AND $2::date)::int AS invoices_count,
       coalesce(sum(greatest(d.total-d.paid_amount,0)) FILTER (WHERE d.manual_paid_reason IS NULL AND d.status<>'archived'),0)::text AS receivables,
       count(d.id) FILTER (WHERE d.manual_paid_reason IS NULL AND d.status<>'archived' AND d.payment_status IN ('unpaid','partial'))::int AS unpaid_count
     FROM companies co LEFT JOIN documents d ON d.company_id=co.id AND ${docWhere.join(" AND ")}
     WHERE NOT co.archived ${f.company_id ? `AND co.id=$${dp.indexOf(f.company_id) + 1}` : ""}
     GROUP BY co.id ORDER BY co.short_name`,
    dp,
  );
  const payWhere = ["p.cancelled_at IS NULL", "p.paid_at BETWEEN $1::date AND $2::date"];
  const pp: unknown[] = [from, to];
  if (f.company_id) payWhere.push(`p.company_id=$${pp.push(f.company_id)}`);
  if (f.client_id) payWhere.push(`p.counterparty_id=$${pp.push(f.client_id)}`);
  if (f.business_id) payWhere.push(`p.order_id IN (SELECT id FROM orders WHERE business_id=$${pp.push(f.business_id)})`);
  const received = await q<{ company_id: string; received: string; refunds: string }>(
    `SELECT p.company_id, coalesce(sum(p.amount) FILTER (WHERE p.kind='incoming'),0)::text received, coalesce(sum(p.amount) FILTER (WHERE p.kind='refund'),0)::text refunds
     FROM payments p WHERE ${payWhere.join(" AND ")} GROUP BY p.company_id`,
    pp,
  );
  const byCompany = companies.map((c) => {
    const r = received.find((x) => x.company_id === c.id);
    return Object.assign(c, { received: r?.received ?? "0", refunds: r?.refunds ?? "0" });
  });
  const unpaidInvoices = await q(
    `SELECT d.id, d.number, d.doc_date, d.due_date, d.total::text, d.paid_amount::text, d.client_name, co.short_name AS company_name
     FROM documents d JOIN companies co ON co.id=d.company_id
     WHERE ${docWhere.join(" AND ")} AND d.manual_paid_reason IS NULL AND d.status<>'archived' AND d.payment_status IN ('unpaid','partial')
       AND d.doc_date <= $2::date AND $1::date IS NOT NULL ORDER BY d.due_date NULLS LAST, d.doc_date LIMIT 100`,
    dp,
  );

  // ---- business directions: orders, cost, profit, payables ----
  const ow = ["o.status<>'cancelled'", "o.order_date BETWEEN $1::date AND $2::date"];
  const op: unknown[] = [from, to];
  if (f.company_id) ow.push(`o.company_id=$${op.push(f.company_id)}`);
  if (f.business_id) ow.push(`o.business_id=$${op.push(f.business_id)}`);
  if (f.client_id) ow.push(`o.client_id=$${op.push(f.client_id)}`);
  if (f.status) ow.push(`o.status=$${op.push(f.status)}`);
  const orders = await q<Record<string, string>>(
    `SELECT o.id, o.business_id, b.name AS business_name, to_char(o.order_date,'YYYY-MM') AS month, o.sale_amount::text,
      (SELECT coalesce(sum(amount),0) FROM order_adjustments a WHERE a.order_id=o.id AND a.kind='discount' AND a.cancelled_at IS NULL)::text AS discounts,
      (SELECT coalesce(sum(amount),0) FROM order_adjustments a WHERE a.order_id=o.id AND a.kind='extra' AND a.cancelled_at IS NULL)::text AS extras,
      (SELECT coalesce(sum(CASE WHEN p.kind='incoming' THEN p.amount ELSE -p.amount END),0) FROM payments p WHERE p.order_id=o.id AND p.cancelled_at IS NULL)::text AS received,
      (SELECT coalesce(sum(amount),0) FROM order_expenses e WHERE e.order_id=o.id AND e.kind='actual' AND e.cancelled_at IS NULL)::text AS actual_cost,
      (SELECT coalesce(sum(amount),0) FROM order_expenses e WHERE e.order_id=o.id AND e.kind='planned' AND e.cancelled_at IS NULL)::text AS planned_cost,
      (SELECT coalesce(sum(amount),0) FROM order_expenses e WHERE e.order_id=o.id AND e.kind='actual' AND e.payment_status='unpaid' AND e.cancelled_at IS NULL)::text AS unpaid_cost
     FROM orders o JOIN businesses b ON b.id=o.business_id WHERE ${ow.join(" AND ")}`,
    op,
  );
  const cents = (v: string) => Math.round(Number(v) * 100);
  const fmt = (v: number) => (v / 100).toFixed(2);
  type Acc = { orders: number; revenue: number; cost: number; profit: number; received: number; payables: number; receivable: number };
  const zero = (): Acc => ({ orders: 0, revenue: 0, cost: 0, profit: 0, received: 0, payables: 0, receivable: 0 });
  const byBusiness = new Map<string, { id: string; name: string; acc: Acc; months: Map<string, Acc> }>();
  for (const o of orders) {
    const fin = orderFinance(o as never);
    let g = byBusiness.get(o.business_id);
    if (!g) byBusiness.set(o.business_id, (g = { id: o.business_id, name: o.business_name, acc: zero(), months: new Map() }));
    const m = g.months.get(o.month) ?? zero();
    for (const a of [g.acc, m]) {
      a.orders++;
      a.revenue += cents(fin.revenue);
      a.cost += cents(fin.cost);
      a.profit += cents(fin.gross_profit);
      a.received += cents(fin.received);
      a.payables += cents(fin.unpaid_expenses);
      a.receivable += Math.max(0, cents(fin.client_balance));
    }
    g.months.set(o.month, m);
  }
  const out = (a: Acc) => ({
    orders: a.orders,
    revenue: fmt(a.revenue),
    cost: fmt(a.cost),
    profit: fmt(a.profit),
    margin: a.revenue ? ((a.profit / a.revenue) * 100).toFixed(1) : null,
    received: fmt(a.received),
    payables: fmt(a.payables),
    receivable: fmt(a.receivable),
  });
  const businesses = [...byBusiness.values()].map((g) => ({
    id: g.id,
    name: g.name,
    ...out(g.acc),
    months: [...g.months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, a]) => ({ month, ...out(a) })),
  }));

  // expenses by the date they were incurred (cash view), per business direction
  const ew = ["e.cancelled_at IS NULL", "e.kind='actual'", "e.expense_date BETWEEN $1::date AND $2::date", "o.status<>'cancelled'"];
  const ep: unknown[] = [from, to];
  if (f.company_id) ew.push(`o.company_id=$${ep.push(f.company_id)}`);
  if (f.business_id) ew.push(`o.business_id=$${ep.push(f.business_id)}`);
  if (f.client_id) ew.push(`o.client_id=$${ep.push(f.client_id)}`);
  const expensesByMonth = await q(
    `SELECT b.name AS business_name, to_char(e.expense_date,'YYYY-MM') AS month, e.category, sum(e.amount)::text AS amount
     FROM order_expenses e JOIN orders o ON o.id=e.order_id JOIN businesses b ON b.id=o.business_id
     WHERE ${ew.join(" AND ")} GROUP BY 1,2,3 ORDER BY 2,1,3`,
    ep,
  );
  const payables = await q(
    `SELECT e.id, e.amount::text, e.expense_date, e.category, coalesce(cl.name, e.payee) AS payee, o.id AS order_id, o.number AS order_number, b.name AS business_name
     FROM order_expenses e JOIN orders o ON o.id=e.order_id JOIN businesses b ON b.id=o.business_id LEFT JOIN clients cl ON cl.id=e.counterparty_id
     WHERE e.cancelled_at IS NULL AND e.kind='actual' AND e.payment_status='unpaid' AND o.status<>'cancelled'
       ${f.business_id ? `AND o.business_id='${f.business_id}'` : ""} ${f.company_id ? `AND o.company_id='${f.company_id}'` : ""}
     ORDER BY e.expense_date LIMIT 100`,
  );
  return { filters: f, byCompany, unpaidInvoices, businesses, expensesByMonth, payables };
}
