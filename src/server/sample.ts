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
      client: { name: "ТОО «Образец Клиента»", bin: "123456789012", address: "г. Астана, ул. Примерная, 1" },
      items: [
        { name: "Пример услуги №1", unit: "шт", quantity: "2", unit_price: "15000" },
        { name: "Пример услуги №2 с длинным наименованием для проверки переноса строк в таблице", unit: "усл", quantity: "1", unit_price: "7500.50" },
      ],
      fields: { contract: "Без договора", work_date_mode: "current" },
    },
  });
}
