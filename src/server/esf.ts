/**
 * Счёт-фактура / ИС ЭСФ: подготовка и проверка данных.
 *
 * Официальная ЭСФ создаётся только в ИС ЭСФ (esf.gov.kz) и подписывается ЭЦП
 * (НУЦ РК). Интеграция через API ИС ЭСФ требует сертификата ЭЦП, подключения
 * NCALayer/подписи на сервере и регистрации в ИС ЭСФ. Этот модуль не выдаёт
 * PDF за ЭСФ: он собирает данные из документа, проверяет обязательные реквизиты
 * и готовит их для ввода/импорта в ИС ЭСФ.
 */
import { q1 } from "./db";
import { notFound } from "./http";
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
  if (c && !c.vat_payer) problems.push("Поставщик не плательщик НДС: выписка ЭСФ обязательна только в случаях, предусмотренных НК РК (проверьте основание)");
  return {
    official: false,
    notice:
      "Это подготовленные данные, а не электронный счёт-фактура. Официальная ЭСФ оформляется в ИС ЭСФ и подписывается ЭЦП. Прямая отправка в ИС ЭСФ требует сертификата ЭЦП и доступа к API ИС ЭСФ.",
    ready: problems.length === 0,
    problems,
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
