/**
 * Exact decimal arithmetic for KZT. Amounts are kept as integer tiyn (BigInt),
 * quantities with 3 decimal places. Rounding: half away from zero.
 */

export function parseDecimal(input: string | number | null | undefined, scale: number): bigint {
  if (input === null || input === undefined || input === "") return BigInt(0);
  let s = String(input).trim().replace(/\s| /g, "").replace(",", ".");
  if (!/^-?\d*(\.\d*)?$/.test(s) || s === "-" || s === ".") throw new Error(`Некорректное число: ${input}`);
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  const [ip, fp = ""] = s.split(".");
  const frac = fp.padEnd(scale + 1, "0");
  let v = BigInt((ip || "0") + frac.slice(0, scale));
  // round half up on next digit
  if (Number(frac[scale]) >= 5) v += BigInt(1);
  return neg ? -v : v;
}

export function formatScaled(v: bigint, scale: number): string {
  const neg = v < BigInt(0);
  const a = neg ? -v : v;
  const s = a.toString().padStart(scale + 1, "0");
  const ip = s.slice(0, s.length - scale);
  const fp = s.slice(s.length - scale);
  return (neg ? "-" : "") + ip + (scale ? "." + fp : "");
}

const TEN = (n: number) => BigInt(10) ** BigInt(n);

function divRound(num: bigint, den: bigint): bigint {
  const neg = (num < BigInt(0)) !== (den < BigInt(0));
  const an = num < BigInt(0) ? -num : num;
  const ad = den < BigInt(0) ? -den : den;
  let q = an / ad;
  if ((an % ad) * BigInt(2) >= ad) q += BigInt(1);
  return neg ? -q : q;
}

/** qty (3 dp) * price (2 dp) -> amount (2 dp) */
export function lineAmount(qty: string | number, price: string | number): string {
  const qv = parseDecimal(qty, 3);
  const pv = parseDecimal(price, 2);
  return formatScaled(divRound(qv * pv, TEN(3)), 2);
}

export function sumAmounts(values: (string | number)[]): string {
  return formatScaled(values.reduce<bigint>((a, v) => a + parseDecimal(v, 2), BigInt(0)), 2);
}

export function sumQty(values: (string | number)[]): string {
  return normalizeQty(formatScaled(values.reduce<bigint>((a, v) => a + parseDecimal(v, 3), BigInt(0)), 3));
}

/** VAT included in a gross amount: gross * rate / (100 + rate) */
export function vatIncluded(gross: string, ratePercent: string | number): string {
  const g = parseDecimal(gross, 2);
  const r = parseDecimal(ratePercent, 2);
  if (r === BigInt(0)) return "0.00";
  return formatScaled(divRound(g * r, TEN(4) + r), 2);
}

export function normalizeQty(q: string | number): string {
  const s = formatScaled(parseDecimal(q, 3), 3);
  return s.replace(/\.?0+$/, "") || "0";
}

export function normalizeMoney(v: string | number): string {
  return formatScaled(parseDecimal(v, 2), 2);
}

/** 14000.5 -> "14 000,50" */
export function formatMoney(v: string | number, withCurrency = false): string {
  const s = normalizeMoney(v);
  const neg = s.startsWith("-");
  const [ip, fp] = s.replace("-", "").split(".");
  const grouped = ip.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (neg ? "-" : "") + grouped + "," + fp + (withCurrency ? " ₸" : "");
}

export function formatQty(v: string | number): string {
  return normalizeQty(v).replace(".", ",");
}

// ---------- Amount in words (Russian) ----------
const ONES_M = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const ONES_F = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const TEENS = ["десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"];
const TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"];
const HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"];

function plural(n: number, forms: [string, string, string]) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
  return forms[2];
}

function triad(n: number, feminine: boolean): string[] {
  const out: string[] = [];
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const o = n % 10;
  if (h) out.push(HUNDREDS[h]);
  if (t === 1) out.push(TEENS[o]);
  else {
    if (t) out.push(TENS[t]);
    if (o) out.push((feminine ? ONES_F : ONES_M)[o]);
  }
  return out;
}

const SCALES: { forms: [string, string, string]; fem: boolean }[] = [
  { forms: ["", "", ""], fem: false },
  { forms: ["тысяча", "тысячи", "тысяч"], fem: true },
  { forms: ["миллион", "миллиона", "миллионов"], fem: false },
  { forms: ["миллиард", "миллиарда", "миллиардов"], fem: false },
  { forms: ["триллион", "триллиона", "триллионов"], fem: false },
];

export function integerToWords(nInput: bigint | number): string {
  let n = BigInt(nInput);
  if (n === BigInt(0)) return "ноль";
  const neg = n < BigInt(0);
  if (neg) n = -n;
  const parts: string[] = [];
  let i = 0;
  while (n > BigInt(0)) {
    const tri = Number(n % BigInt(1000));
    if (tri) {
      const words = triad(tri, SCALES[i].fem);
      if (i > 0) words.push(plural(tri, SCALES[i].forms));
      parts.unshift(words.join(" "));
    }
    n = n / BigInt(1000);
    i++;
    if (i >= SCALES.length && n > BigInt(0)) throw new Error("Слишком большое число");
  }
  return (neg ? "минус " : "") + parts.join(" ");
}

/** "14000.00" -> "четырнадцать тысяч тенге 00 тиын" */
export function amountInWords(v: string | number, opts: { capitalize?: boolean } = {}): string {
  const s = normalizeMoney(v);
  const [ip, fp] = s.replace("-", "").split(".");
  let words = integerToWords(BigInt(ip));
  if (s.startsWith("-")) words = "минус " + words;
  let r = `${words} тенге ${fp} тиын`;
  if (opts.capitalize) r = r[0].toUpperCase() + r.slice(1);
  return r;
}

export function integerWords(v: string | number, capitalize = false): string {
  const s = normalizeMoney(v);
  const w = integerToWords(BigInt(s.replace("-", "").split(".")[0]));
  return capitalize ? w[0].toUpperCase() + w.slice(1) : w;
}

/** VAT added on top of a net amount: net * rate / 100 */
export function vatOnTop(net: string, ratePercent: string | number): string {
  const n = parseDecimal(net, 2);
  const r = parseDecimal(ratePercent, 2);
  if (r === BigInt(0)) return "0.00";
  return formatScaled(divRound(n * r, TEN(4)), 2);
}

const FRACTION_NAMES: [string, string, string][] = [
  ["десятая", "десятых", "десятых"],
  ["сотая", "сотых", "сотых"],
  ["тысячная", "тысячных", "тысячных"],
];
function feminine(words: string): string {
  return words.replace(/(^|\s)один$/, "$1одна").replace(/(^|\s)два$/, "$1две");
}

/** Quantity in words: "3" -> "три", "2.5" -> "две целых пять десятых" */
export function quantityInWords(q: string | number, capitalize = false): string {
  const s = normalizeQty(q);
  const [ip, fp = ""] = s.replace("-", "").split(".");
  let words: string;
  if (!fp) words = integerToWords(BigInt(ip));
  else {
    const iw = feminine(integerToWords(BigInt(ip)));
    const fn = Number(fp);
    const fw = feminine(integerToWords(BigInt(fn)));
    words = `${iw} ${plural(Number(ip), ["целая", "целых", "целых"])} ${fw} ${plural(fn, FRACTION_NAMES[fp.length - 1])}`;
  }
  if (s.startsWith("-")) words = "минус " + words;
  return capitalize ? words[0].toUpperCase() + words.slice(1) : words;
}
