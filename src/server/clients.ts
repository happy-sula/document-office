import { z } from "zod";
import { q, q1 } from "./db";
import { audit } from "./audit";
import { notFound, HttpError } from "./http";

const s = (max = 500) => z.string().trim().max(max).default("");
export const clientSchema = z.object({
  name: z.string().trim().min(1, "Укажите наименование").max(500),
  legal_form: s(20),
  bin: z.string().trim().regex(/^(\d{12})?$/, "ИИН/БИН — 12 цифр").default(""),
  address: s(),
  phone: s(100),
  email: z.union([z.literal(""), z.string().trim().email("Некорректный email")]).default(""),
  bank_name: s(200),
  bik: s(20),
  iik: s(40),
  director_name: s(200),
  director_position: s(200),
  contract: s(300),
  notes: s(2000),
  contact_person: s(200),
  roles: z.array(z.enum(["client", "contractor", "supplier"])).min(1, "Укажите хотя бы одну роль").default(["client"]),
});
const COLS = Object.keys(clientSchema.shape);

export const COUNTERPARTY_ROLES = { client: "Клиент", contractor: "Подрядчик", supplier: "Поставщик" } as const;

/** Financial summary columns for a counterparty (invoices issued to it, money received, current debt). */
const FIN_SQL = `
  (SELECT count(*) FROM documents d WHERE d.client_id=c.id)::int AS documents_count,
  (SELECT count(*) FROM orders o WHERE o.client_id=c.id)::int AS orders_count,
  (SELECT coalesce(sum(d.total),0) FROM documents d WHERE d.client_id=c.id AND d.doc_type='invoice' AND d.status NOT IN ('draft','cancelled'))::text AS invoiced_total,
  (SELECT coalesce(sum(CASE WHEN p.kind='incoming' THEN p.amount ELSE -p.amount END),0) FROM payments p
     LEFT JOIN documents d ON d.id=p.document_id LEFT JOIN orders o ON o.id=p.order_id
     WHERE p.cancelled_at IS NULL AND coalesce(p.counterparty_id, d.client_id, o.client_id)=c.id)::text AS paid_total,
  (SELECT coalesce(sum(greatest(d.total - d.paid_amount, 0)),0) FROM documents d
     WHERE d.client_id=c.id AND d.doc_type='invoice' AND d.status NOT IN ('draft','cancelled','archived') AND d.manual_paid_reason IS NULL)::text AS debt_total`;

export async function listClients(search = "", limit = 200, role = "", archived = false) {
  const term = `%${search.trim().toLowerCase()}%`;
  return q(
    `SELECT c.*, ${FIN_SQL}
     FROM clients c WHERE ($1='%%' OR lower(name) LIKE $1 OR bin LIKE $1) AND ($3='' OR $3 = ANY(c.roles)) AND c.archived=$4
     ORDER BY name LIMIT $2`,
    [term, limit, role, archived],
  );
}

export async function getClient(id: string) {
  const c = await q1("SELECT * FROM clients WHERE id=$1", [id]);
  if (!c) throw notFound("Контрагент не найден");
  return c;
}

/** Full card: requisites, finance summary, documents, orders, payments, expenses paid to it. */
export async function getCounterpartyCard(id: string) {
  const c = await q1<Record<string, string>>(`SELECT c.*, ${FIN_SQL} FROM clients c WHERE c.id=$1`, [id]);
  if (!c) throw notFound("Контрагент не найден");
  const documents = await q(
    `SELECT d.id, d.doc_type, d.number, d.doc_date, d.status, d.payment_status, d.total::text, d.paid_amount::text, d.title, co.short_name AS company_name
     FROM documents d JOIN companies co ON co.id=d.company_id WHERE d.client_id=$1 ORDER BY d.doc_date DESC, d.created_at DESC LIMIT 300`,
    [id],
  );
  const orders = await q(
    `SELECT o.id, o.number, o.title, o.status, o.order_date, o.sale_amount::text, b.name AS business_name
     FROM orders o JOIN businesses b ON b.id=o.business_id WHERE o.client_id=$1 ORDER BY o.order_date DESC LIMIT 300`,
    [id],
  );
  const payments = await q(
    `SELECT p.id, p.kind, p.amount::text, p.paid_at, p.method, p.cancelled_at, d.number AS document_number, d.id AS document_id, o.number AS order_number, o.id AS order_id
     FROM payments p LEFT JOIN documents d ON d.id=p.document_id LEFT JOIN orders o ON o.id=p.order_id
     WHERE coalesce(p.counterparty_id, d.client_id, o.client_id)=$1 ORDER BY p.paid_at DESC LIMIT 300`,
    [id],
  );
  const expenses = await q(
    `SELECT e.id, e.amount::text, e.expense_date, e.category, e.kind, e.payment_status, e.description, o.id AS order_id, o.number AS order_number
     FROM order_expenses e JOIN orders o ON o.id=e.order_id WHERE e.counterparty_id=$1 AND e.cancelled_at IS NULL ORDER BY e.expense_date DESC LIMIT 300`,
    [id],
  );
  return Object.assign(c, { documents, orders, payments, expenses });
}

export async function createClient(input: unknown, userId: string) {
  const d = clientSchema.parse(input);
  if (d.bin) {
    const ex = await q1<{ id: string; name: string }>("SELECT id, name FROM clients WHERE bin=$1", [d.bin]);
    if (ex) throw new HttpError(409, `Клиент с ИИН/БИН ${d.bin} уже есть: ${ex.name}`);
  }
  const row = await q1<{ id: string }>(
    `INSERT INTO clients(${COLS.join(",")}) VALUES (${COLS.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
    COLS.map((k) => (d as Record<string, unknown>)[k]),
  );
  await audit(userId, "client.create", "client", row!.id, { name: d.name });
  return row;
}

export async function updateClient(id: string, input: unknown, userId: string) {
  await getClient(id);
  const d = clientSchema.parse(input);
  const row = await q1(
    `UPDATE clients SET ${COLS.map((k, i) => `${k}=$${i + 2}`).join(",")}, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, ...COLS.map((k) => (d as Record<string, unknown>)[k])],
  );
  await audit(userId, "client.update", "client", id, {});
  return row;
}

export async function setClientArchived(id: string, archived: boolean, userId: string) {
  await getClient(id);
  await q("UPDATE clients SET archived=$2, updated_at=now() WHERE id=$1", [id, archived]);
  await audit(userId, archived ? "client.archive" : "client.unarchive", "client", id, {});
  return { ok: true };
}

export async function deleteClient(id: string, userId: string) {
  const used = await q1(
    `SELECT 1 FROM documents WHERE client_id=$1 UNION ALL SELECT 1 FROM orders WHERE client_id=$1
     UNION ALL SELECT 1 FROM payments WHERE counterparty_id=$1 UNION ALL SELECT 1 FROM order_expenses WHERE counterparty_id=$1 LIMIT 1`,
    [id],
  );
  if (used) throw new HttpError(409, "Контрагент используется в документах, заказах или платежах — удаление невозможно. Его можно отправить в архив.");
  await q("DELETE FROM clients WHERE id=$1", [id]);
  await audit(userId, "client.delete", "client", id, {});
}
