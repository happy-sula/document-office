import { describe, expect, it } from "vitest";
import { amountInWords, formatMoney, lineAmount, sumAmounts, vatIncluded, integerToWords } from "../src/server/money";
import { suggestForText } from "../src/server/templates/expr";
import { shiftRefsInFormula } from "../src/server/templates/xlsx";
import { parseDocFileName, parseDealFolder, namesMatch, applyPattern, findTotal } from "../src/server/google/sync";
import { formatNumber } from "../src/server/numbering";
import { guessDocType } from "../src/lib/doctypes";
import { shortFio } from "../src/server/context";

describe("money", () => {
  it("exact decimal math", () => {
    expect(lineAmount("3", "0.1")).toBe("0.30");
    expect(lineAmount("1.5", "333.33")).toBe("500.00"); // 499.995 -> 500.00 half-up
    expect(lineAmount("0.333", "3")).toBe("1.00");
    expect(sumAmounts(["0.10", "0.20"])).toBe("0.30");
    expect(vatIncluded("11200.00", 12)).toBe("1200.00");
    expect(formatMoney("1234567.5")).toBe("1 234 567,50");
  });
  it("amount in words (Russian, KZT)", () => {
    expect(amountInWords("14000")).toBe("четырнадцать тысяч тенге 00 тиын");
    expect(amountInWords("42500.05")).toBe("сорок две тысячи пятьсот тенге 05 тиын");
    expect(amountInWords("1001.5", { capitalize: true })).toBe("Одна тысяча один тенге 50 тиын");
    expect(integerToWords(2_000_000)).toBe("два миллиона");
    expect(integerToWords(111)).toBe("сто одиннадцать");
    expect(integerToWords(21000)).toBe("двадцать одна тысяча");
    expect(amountInWords("0")).toBe("ноль тенге 00 тиын");
  });
});

describe("template placeholder suggestions", () => {
  it("recognizes the user's existing placeholders", () => {
    expect(suggestForText("Счет на оплату №___ от __.__.____")).toBe("Счет на оплату №{{document_number}} от {{document_date}}");
    expect(suggestForText("ИИН/БИН: [номер], [наименование покупателя], [адрес покупателя]")).toBe("ИИН/БИН: {{client_bin}}, {{client_name}}, {{client_address}}");
    expect(suggestForText("Всего к оплате: [сумма прописью] тенге 00 тиын")).toBe("Всего к оплате: {{amount_words}}");
    expect(suggestForText("Всего к оплате: ноль тенге 00 тиын")).toBe("Всего к оплате: {{amount_words}}");
    expect(suggestForText("Всего наименований 1, на сумму 0 KZT")).toBe("Всего наименований {{items_count}}, на сумму {{total_amount}} KZT");
    expect(suggestForText("Обычный текст")).toBeNull();
  });
});

describe("xlsx formula shifting", () => {
  it("shifts refs below the repeated row and grows ranges", () => {
    expect(shiftRefsInFormula("SUM(AG27:AG28)", 27, 2)).toBe("SUM(AG27:AG30)");
    expect(shiftRefsInFormula("AG30*2", 27, 2)).toBe("AG32*2");
    expect(shiftRefsInFormula("AA27*T27", 27, 2)).toBe("AA27*T27");
    expect(shiftRefsInFormula('"A30"&B30', 27, 1)).toBe('"A30"&B31');
  });
});

describe("drive name parsing", () => {
  it("parses existing file and folder names", () => {
    expect(parseDocFileName("Счёт на оплату №110 от 09.12.2026 - ТОО PARKETIKO.xlsx")).toEqual({ docType: "invoice", number: "110", date: "2026-12-09", client: "ТОО PARKETIKO", ext: "xlsx" });
    expect(parseDocFileName("АВР №12 от 05.12.2026 - ТОО UniOil.pdf").docType).toBe("avr");
    expect(parseDealFolder("№110 — ТОО PARKETIKO")).toEqual({ number: "110", client: "ТОО PARKETIKO" });
    expect(guessDocType("Подписанные документы")).toBeNull();
  });
  it("matches companies to folders by name, incl. Kazakh letters", () => {
    expect(namesMatch("ИП Мәткерім Н.Д", "ИП Маткерим")).toBe(true);
    expect(namesMatch("ИП 13 Sep", "ИП 13 Sep")).toBe(true);
    expect(namesMatch("ИП 13 Sep", "ИП Маткерим")).toBe(false);
  });
  it("builds file names", () => {
    expect(applyPattern("{type} №{number} от {date} - {client}", { number: "105", date: "2026-12-10", client: "ТОО A/B", type: "АВР", company: "x" })).toBe("АВР №105 от 10.12.2026 - ТОО A B");
  });
  it("finds totals in imported sheets", () => {
    expect(findTotal([["Итого:", "", "14000"], ["x"]])).toBe("14000.00");
  });
});

describe("numbering", () => {
  it("formats prefix/suffix/padding", () => {
    expect(formatNumber({ prefix: "", suffix: "", pad_length: 3 }, 1)).toBe("001");
    expect(formatNumber({ prefix: "СЧ-", suffix: "/26", pad_length: 0 }, 105)).toBe("СЧ-105/26");
  });
  it("short FIO", () => {
    expect(shortFio("Хапизов Сабит Нурланович")).toBe("Хапизов С. Н.");
    expect(shortFio("Хапизов С. Н.")).toBe("Хапизов С. Н.");
  });
});
