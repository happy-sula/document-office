import type { VarMap } from "./types";

const VAR_RE = /\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}/g;

/** If the expression is exactly one variable, return its name. */
export function singleVar(expr: string): string | null {
  const m = /^\s*\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}\s*$/.exec(expr);
  return m ? m[1] : null;
}

export function exprVars(expr: string): string[] {
  return [...expr.matchAll(VAR_RE)].map((m) => m[1]);
}

export function renderExpr(expr: string, vars: VarMap, item?: VarMap): string {
  return expr.replace(VAR_RE, (_m, name: string) => {
    if (name.startsWith("item.")) return item?.[name.slice(5)]?.text ?? "";
    return vars[name]?.text ?? "";
  });
}

const BRACKET_RULES: [RegExp, string][] = [
  [/сумма\s+прописью/i, "{{amount_words}}"],
  [/иин\s*\/?\s*бин\s+(заказчика|покупателя|клиента)/i, "{{client_bin}}"],
  [/адрес\s+(заказчика|покупателя|клиента)/i, "{{client_address}}"],
  [/наименование\s+(заказчика|покупателя|клиента)/i, "{{client_name}}"],
  [/договор/i, "{{contract}}"],
  [/наименование\s+(услуги|работ|товара)/i, "{{service_name}}"],
  [/^номер$|^иин|^бин/i, "{{client_bin}}"],
  [/^сумма$|итог/i, "{{total_amount}}"],
  [/дата\s+выполнения/i, "{{work_date}}"],
  [/^дата/i, "{{document_date}}"],
  [/номер\s+документа|№\s*документа/i, "{{document_number}}"],
  [/основание/i, "{{basis}}"],
  [/телефон/i, "{{client_phone}}"],
];

/**
 * Suggest a replacement expression for a template cell/paragraph text that looks
 * like a fill-in field. Returns null when the text has no placeholder.
 */
export function suggestForText(text: string): string | null {
  let s = text;
  let changed = false;
  // "[сумма прописью] тенге 00 тиын" -> amount_words already contains "тенге 00 тиын"
  s = s.replace(/\[\s*сумма\s+прописью\s*\]\s*тенге\s*\d{0,2}\s*тиын/gi, () => {
    changed = true;
    return "{{amount_words}}";
  });
  s = s.replace(/\[([^\]\n]{1,80})\]/g, (m, label: string) => {
    for (const [re, v] of BRACKET_RULES) {
      if (re.test(label.trim())) {
        changed = true;
        return v;
      }
    }
    changed = true; // unknown placeholder: keep it but report it
    return m;
  });
  s = s.replace(/№\s*_{2,}/g, () => {
    changed = true;
    return "№{{document_number}}";
  });
  s = s.replace(/_{1,2}\.\s?_{1,2}\.\s?_{2,4}(\s*г\.?)?/g, () => {
    changed = true;
    return "{{document_date}}";
  });
  if (/^\s*_{2,}\s*$/.test(s)) {
    changed = true;
    s = "{{document_number}}";
  }
  s = s.replace(/(Всего наименований\s+)\d+/i, (_m, a) => {
    changed = true;
    return `${a}{{items_count}}`;
  });
  // already-filled sample amounts: "на сумму 0 KZT", "на сумму 14 000,00 тенге"
  s = s.replace(/(на сумму\s+)\d(?:[\d\s ]*\d)?(?:[.,]\d{1,2})?(\s*(?:KZT|тенге|₸))/i, (_m, a, b) => {
    changed = true;
    return `${a}{{total_amount}}${b}`;
  });
  // "Всего к оплате: ноль тенге 00 тиын" (sample amount in words)
  s = s.replace(/((?:Всего|Итого)\s+к оплате:?\s*)(?!\{\{)[а-яё\s-]+?\s+тенге\s+\d{2}\s+тиын/i, (_m, a) => {
    changed = true;
    return `${a}{{amount_words}}`;
  });
  return changed ? s : null;
}
