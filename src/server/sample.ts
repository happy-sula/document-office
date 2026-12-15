import { q1 } from "./db";
import { buildContext, type CompanySnap } from "./context";
import { todayAlmaty } from "./dates";

export async function sampleContext(companyId: string | null, docType: string) {
  const company =
    (companyId
      ? await q1<CompanySnap>("SELECT *, vat_rate::text FROM companies WHERE id=$1", [companyId])
      : null) ||
    ({
      id: "",
      full_name: "ИП Пример",
      short_name: "ИП Пример",
      nickname: "",
      legal_form: "ИП",
      bin: "000000000000",
      legal_address: "г. Алматы",
      actual_address: "",
      phone: "",
      email: "",
      bank_name: "АО «Банк»",
      bik: "XXXXKZKA",
      iik: "KZ000000000000000000",
      kbe: "19",
      knp: "859",
      director_name: "Иванов Иван Иванович",
      director_position: "Индивидуальный предприниматель",
      signer_name: "Иванов И. И.",
      signer_basis: "",
      vat_payer: false,
      vat_rate: "0",
    } as CompanySnap);
  return buildContext({
    docType,
    number: "000",
    date: todayAlmaty(),
    data: {
      company,
      client: {
        name: "ТОО «Образец Клиента»",
        bin: "123456789012",
        address: "г. Астана, ул. Примерная, 1",
        iik: "KZ000000000000000001",
        bank_name: "АО «Банк Клиента»",
        bik: "XXXXKZKB",
        director_name: "Петров Пётр Петрович",
        director_position: "Директор",
      },
      items: [
        { name: "Пример позиции №1", code: "0001", unit: "шт", quantity: "2", qty_requested: "2", unit_price: "15000", work_date: todayAlmaty(), report_info: "" },
        { name: "Пример позиции №2 с длинным наименованием для проверки переноса строк в таблице", code: "0002", unit: "усл", quantity: "1", qty_requested: "1", unit_price: "7500.50" },
      ],
      fields: {
        contract: "Без договора",
        work_date_mode: "current",
        turnover_date: todayAlmaty(),
        payment_terms: "Безналичный расчет",
        dispatch_method: "Самовывоз",
      },
    },
  });
}
