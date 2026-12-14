/**
 * Счёт-фактура / ИС ЭСФ: подготовка и проверка данных.
 *
 * Официальная ЭСФ создаётся только в ИС ЭСФ (esf.gov.kz) и подписывается ЭЦП
 * (НУЦ РК). Интеграция через API ИС ЭСФ требует сертификата ЭЦП, подключения
 * NCALayer/подписи на сервере и регистрации в ИС ЭСФ. Этот модуль не выдаёт
 * PDF за ЭСФ: он собирает данные из документа, проверяет обязательные реквизиты
 * и готовит их для ввода/импорта в ИС ЭСФ.
 */
import crypto from "node:crypto";
import { z } from "zod";
import { q, q1, tx } from "./db";
import { HttpError, bad, notFound } from "./http";
import { audit, docEvent } from "./audit";
import { computeTotals, type DocData } from "./context";
import { ruDate } from "./dates";

export async function prepareEsf(docId: string) {
  const d = await q1<{ id: string; doc_type: string; number: string; doc_date: string; data: DocData; status: string }>(
    "SELECT id, doc_type, number, doc_date, data, status FROM documents WHERE id=$1",
    [docId],
  );
  if (!d) throw notFound();
  const c = d.data.company;
  const cl = d.data.client;
  const t = computeTotals(d.data.items || [], c?.vat_payer ? c.vat_rate : 0);
  const problems: string[] = [];
  if (!c?.bin || !/^\d{12}$/.test(c.bin)) problems.push("Нет ИИН/БИН поставщика (12 цифр)");
  if (!cl?.bin || !/^\d{12}$/.test(cl.bin)) problems.push("Нет ИИН/БИН получателя (12 цифр)");
  if (!cl?.address) problems.push("Нет адреса получателя");
  if (!c?.legal_address) problems.push("Нет адреса поставщика");
  if (!c?.iik) problems.push("Нет ИИК поставщика");
  if (!(d.data.items || []).length) problems.push("Нет позиций");
  const warnings: string[] = [];
  if (c && !c.vat_payer) warnings.push("Поставщик не плательщик НДС: выписка ЭСФ обязательна только в случаях, предусмотренных НК РК (проверьте основание)");
  return {
    official: false,
    notice:
      "Это подготовленные данные, а не электронный счёт-фактура. Официальная ЭСФ оформляется в ИС ЭСФ и подписывается ЭЦП. Прямая отправка в ИС ЭСФ требует сертификата ЭЦП и доступа к API ИС ЭСФ.",
    ready: problems.length === 0,
    problems,
    warnings,
    data: {
      date: ruDate(d.doc_date),
      turnoverDate: ruDate(d.data.fields?.work_date || d.doc_date),
      number: d.number,
      seller: { tin: c?.bin, name: c?.full_name, address: c?.legal_address, iik: c?.iik, bik: c?.bik, bank: c?.bank_name, kbe: c?.kbe },
      customer: { tin: cl?.bin, name: cl?.name, address: cl?.address },
      contract: d.data.fields?.contract || "Без договора",
      products: t.lines.map((l, i) => ({
        n: i + 1,
        description: l.name,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: l.unit_price,
        priceWithoutTax: l.amount,
        ndsRate: c?.vat_payer ? Number(c.vat_rate) : null,
      })),
      totalPriceWithTax: t.total,
      totalNdsAmount: t.vat,
      totalPriceWithoutTax: t.withoutVat,
    },
  };
}

/**
 * Gateway to IS ESF. Direct sending needs: registration of the taxpayer in IS ESF, the ЭЦП (AUTH + signing
 * key of the ИП) and signing on the user's computer through NCALayer — the private key must never be stored
 * on this server. Until those are provided the gateway reports "not configured" and NOTHING is sent;
 * the user issues the ESF in esf.gov.kz and records the registration number here.
 */
export function esfGatewayStatus() {
  return {
    configured: false,
    reason:
      "Прямая отправка в ИС ЭСФ не подключена: нужна регистрация в ИС ЭСФ, ЭЦП владельца и подпись через NCALayer на компьютере пользователя. Оформите ЭСФ на esf.gov.kz и внесите регистрационный номер.",
    portal: "https://esf.gov.kz",
  };
}

const ESF_STATUSES = ["prepared", "submitted", "delivered", "declined", "revoked", "error"] as const;

/** Freeze the prepared data (with hash) so a second preparation of the same document is detected. */
export async function createEsfRecord(docId: string, userId: string) {
  const prep = await prepareEsf(docId);
  if (!prep.ready) throw bad("Данные не готовы для ЭСФ: " + prep.problems.join("; "), prep.problems);
  const payloadHash = crypto.createHash("sha256").update(JSON.stringify(prep.data)).digest("hex");
  return tx(async (c) => {
    const d = await q1<{ status: string }>("SELECT status FROM documents WHERE id=$1 FOR UPDATE", [docId], c);
    if (!d) throw notFound();
    if (d.status === "draft" || d.status === "cancelled") throw bad("Документ в статусе черновик/отменён");
    const active = await q1<{ id: string; status: string }>("SELECT id, status FROM esf_records WHERE document_id=$1 AND status NOT IN ('revoked','error','declined')", [docId], c);
    if (active) throw new HttpError(409, "По этому документу уже есть активная запись ЭСФ — повторное создание заблокировано");
    const r = await q1<{ id: string }>(
      "INSERT INTO esf_records(document_id, payload, payload_hash, created_by) VALUES ($1,$2,$3,$4) RETURNING id",
      [docId, JSON.stringify(prep.data), payloadHash, userId],
      c,
    );
    await q("INSERT INTO esf_events(esf_id, user_id, action, details) VALUES ($1,$2,'prepared',$3)", [r!.id, userId, { payload_hash: payloadHash }], c);
    await docEvent(docId, userId, "esf.prepared", { esf_record: r!.id }, c);
    await audit(userId, "esf.prepare", "document", docId, {}, c);
    return { id: r!.id };
  });
}

const updSchema = z.object({
  status: z.enum(ESF_STATUSES),
  registration_number: z.string().trim().max(100).optional(),
  esf_id: z.string().trim().max(100).optional(),
  error: z.string().trim().max(2000).optional(),
  note: z.string().trim().max(1000).optional().default(""),
});

/** Record what happened in IS ESF (entered by the user from the portal). History is kept. */
export async function updateEsfRecord(docId: string, recId: string, raw: unknown, userId: string) {
  const d = updSchema.parse(raw);
  if (d.status === "error" && !d.error) throw bad("Опишите ошибку");
  return tx(async (c) => {
    const r = await q1<{ status: string; registration_number: string | null }>("SELECT status, registration_number FROM esf_records WHERE id=$1 AND document_id=$2 FOR UPDATE", [recId, docId], c);
    if (!r) throw notFound("Запись ЭСФ не найдена");
    if (["submitted", "delivered"].includes(d.status) && !d.registration_number && !r.registration_number) throw bad("Укажите регистрационный номер ЭСФ из ИС ЭСФ");
    if (r.registration_number && d.registration_number && d.registration_number !== r.registration_number) throw bad("Регистрационный номер уже сохранён и не меняется");
    if (d.registration_number) {
      const dup = await q1("SELECT 1 FROM esf_records WHERE registration_number=$1 AND id<>$2", [d.registration_number, recId], c);
      if (dup) throw new HttpError(409, "Этот регистрационный номер ЭСФ уже привязан к другому документу");
    }
    await q(
      "UPDATE esf_records SET status=$2, registration_number=coalesce($3, registration_number), esf_id=coalesce($4, esf_id), error=$5, updated_at=now() WHERE id=$1",
      [recId, d.status, d.registration_number || null, d.esf_id || null, d.error || null],
      c,
    );
    await q("INSERT INTO esf_events(esf_id, user_id, action, details) VALUES ($1,$2,'status',$3)", [recId, userId, { from: r.status, ...d }], c);
    await docEvent(docId, userId, "esf.status", { from: r.status, to: d.status, registration_number: d.registration_number }, c);
    await audit(userId, "esf.update", "document", docId, { status: d.status }, c);
    return { ok: true };
  });
}

export async function esfHistory(docId: string) {
  const records = await q("SELECT r.*, u.name AS user_name FROM esf_records r LEFT JOIN users u ON u.id=r.created_by WHERE r.document_id=$1 ORDER BY r.created_at DESC", [docId]);
  const events = await q(
    "SELECT e.*, u.name AS user_name FROM esf_events e JOIN esf_records r ON r.id=e.esf_id LEFT JOIN users u ON u.id=e.user_id WHERE r.document_id=$1 ORDER BY e.at DESC",
    [docId],
  );
  return { gateway: esfGatewayStatus(), records, events };
}
