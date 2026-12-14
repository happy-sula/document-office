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
  actual_address: s(),
  kbe: z.string().trim().regex(/^(\d{2})?$/, "КБе — 2 цифры").default(""),
  phone: s(100),
  email: z.union([z.literal(""), z.string().trim().email("Некорректный email")]).default(""),
  bank_name: s(200),
  bik: s(20),
  iik: s(40),
  director_name: s(200),
  director_position: s(200),
  contract: s(300),
  notes: s(2000),
});
const COLS = Object.keys(clientSchema.shape);

export async function listClients(search = "", limit = 200) {
  const term = `%${search.trim().toLowerCase()}%`;
  return q(
    `SELECT c.*, (SELECT count(*) FROM documents d WHERE d.client_id=c.id)::int AS documents_count,
            (SELECT coalesce(sum(total),0) FROM documents d WHERE d.client_id=c.id AND d.status<>'cancelled' AND d.doc_type='invoice')::text AS invoiced_total
     FROM clients c WHERE ($1='%%' OR lower(name) LIKE $1 OR bin LIKE $1) ORDER BY name LIMIT $2`,
    [term, limit],
  );
}

export async function getClient(id: string) {
  const c = await q1("SELECT * FROM clients WHERE id=$1", [id]);
  if (!c) throw notFound("Клиент не найден");
  return c;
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
  if (d.bin) {
    const ex = await q1<{ id: string; name: string }>("SELECT id, name FROM clients WHERE bin=$1 AND id<>$2", [d.bin, id]);
    if (ex) throw new HttpError(409, `ИИН/БИН ${d.bin} уже указан у другого клиента: ${ex.name}`);
  }
  const row = await q1(
    `UPDATE clients SET ${COLS.map((k, i) => `${k}=$${i + 2}`).join(",")}, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, ...COLS.map((k) => (d as Record<string, unknown>)[k])],
  );
  await audit(userId, "client.update", "client", id, { name: d.name });
  return row;
}

export async function deleteClient(id: string, userId: string) {
  const used = await q1("SELECT 1 FROM documents WHERE client_id=$1 LIMIT 1", [id]);
  if (used) throw new HttpError(409, "Клиент используется в документах — удаление невозможно");
  await q("DELETE FROM clients WHERE id=$1", [id]);
  await audit(userId, "client.delete", "client", id, {});
}
