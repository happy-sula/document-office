/**
 * XLSX template engine that edits the original OOXML directly, so that the
 * template's design (fonts, borders, merges, column widths, images, page setup)
 * is preserved byte-for-byte except for the cells we fill.
 */
import JSZip from "jszip";
import type { RenderContext, TemplateMapping, DetectedField, DetectionResult } from "./types";
import { renderExpr, singleVar, suggestForText } from "./expr";

// ---------- helpers ----------
export function colToNum(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function numToCol(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
export function splitRef(ref: string): { col: string; row: number } {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(ref);
  if (!m) throw new Error("Некорректная ссылка на ячейку: " + ref);
  return { col: m[1], row: Number(m[2]) };
}

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // strip chars illegal in XML 1.0
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}
export function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function textOfSi(si: string): string {
  // concatenate all <t> contents (ignoring phonetic runs <rPh>)
  const noPh = si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(noPh))) out += m[1] ? xmlUnescape(m[1]) : "";
  return out;
}

/** Shift every A1 reference whose row is > afterRow by `by`. Handles ranges (end row == afterRow is expanded). */
export function shiftRefsInFormula(formula: string, afterRow: number, by: number): string {
  if (by === 0) return formula;
  // Avoid touching string literals
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      // ranges first
      part = part.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+):(\$?)([A-Z]{1,3})(\$?)(\d+)/g, (_m, d1, c1, d2, r1, d3, c2, d4, r2) => {
        let a = Number(r1);
        let b = Number(r2);
        if (a > afterRow) a += by;
        if (b >= afterRow) b += by; // ranges ending on the repeated row grow with it
        return `${d1}${c1}${d2}${a}:${d3}${c2}${d4}${b}`;
      });
      return part.replace(/(^|[^A-Z0-9:$])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d:(])/g, (m, pre, d1, c, d2, r) => {
        const n = Number(r);
        return n > afterRow ? `${pre}${d1}${c}${d2}${n + by}` : m;
      });
    })
    .join("");
}

/** For a cloned item row: move references to the template row R to row R+offset (only non-absolute rows). */
function retargetRowRefs(formula: string, row: number, offset: number): string {
  if (!offset) return formula;
  return formula.replace(/(^|[^A-Z0-9$])(\$?)([A-Z]{1,3})(\d+)(?![\d(])/g, (m, pre, d1, c, r) =>
    Number(r) === row ? `${pre}${d1}${c}${row + offset}` : m,
  );
}

function shiftSqref(sqref: string, afterRow: number, by: number): string {
  return sqref
    .split(/\s+/)
    .map((r) => shiftRefsInFormula(r, afterRow, by))
    .join(" ");
}

type Cell = { ref: string; col: string; row: number; attrs: string; inner: string | null; raw: string };
type Row = { r: number; attrs: string; cells: Cell[]; raw: string };

const ROW_RE = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
const CELL_RE = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m ? m[1] : null;
}
function setAttr(attrs: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${name}="[^"]*"`);
  if (value === null) return attrs.replace(re, "");
  if (re.test(attrs)) return attrs.replace(re, ` ${name}="${value}"`);
  return `${attrs} ${name}="${value}"`;
}

function parseRows(sheetData: string): Row[] {
  const rows: Row[] = [];
  let m: RegExpExecArray | null;
  ROW_RE.lastIndex = 0;
  while ((m = ROW_RE.exec(sheetData))) {
    const attrs = m[1];
    const r = Number(attr(attrs, "r"));
    const cells: Cell[] = [];
    const inner = m[2] || "";
    let c: RegExpExecArray | null;
    const cre = new RegExp(CELL_RE.source, "g");
    while ((c = cre.exec(inner))) {
      const ref = attr(c[1], "r")!;
      const { col, row } = splitRef(ref);
      cells.push({ ref, col, row, attrs: c[1], inner: c[2] ?? null, raw: c[0] });
    }
    rows.push({ r, attrs, cells, raw: m[0] });
  }
  return rows;
}

function cellText(cell: Cell, sst: string[]): { text: string | null; formula: string | null; number: string | null } {
  const t = attr(cell.attrs, "t");
  const inner = cell.inner || "";
  const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner);
  const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
  const formula = f ? xmlUnescape(f[1]) : null;
  if (t === "s" && v) return { text: sst[Number(v[1])] ?? "", formula, number: null };
  if (t === "inlineStr") return { text: textOfSi(inner), formula, number: null };
  if (t === "str") return { text: v ? xmlUnescape(v[1]) : "", formula, number: null };
  if (v && (t === null || t === "n")) return { text: null, formula, number: v[1] };
  return { text: null, formula, number: null };
}

function buildCell(ref: string, attrs: string, value: { kind: "string"; text: string } | { kind: "number"; value: string } | { kind: "empty" }): string {
  let a = setAttr(attrs, "r", ref);
  a = setAttr(a, "t", null);
  if (value.kind === "empty") return `<c${a}/>`;
  if (value.kind === "number") return `<c${a}><v>${value.value}</v></c>`;
  a = setAttr(a, "t", "inlineStr");
  return `<c${a}><is><t xml:space="preserve">${xmlEscape(value.text)}</t></is></c>`;
}

function rebuildCellRef(cell: Cell, newRow: number, formulaTransform?: (f: string) => string): string {
  const ref = `${cell.col}${newRow}`;
  let a = setAttr(cell.attrs, "r", ref);
  if (cell.inner === null) return `<c${a}/>`;
  let inner = cell.inner;
  if (formulaTransform) {
    inner = inner.replace(/<f\b([^>]*)>([\s\S]*?)<\/f>/, (_m, fa, f) => {
      // shared formulas: drop the 'ref' range attr shifting complexity by shifting it too
      let fa2 = fa;
      const r = /ref="([^"]+)"/.exec(fa);
      if (r) fa2 = fa.replace(r[0], `ref="${formulaTransform(r[1])}"`);
      return `<f${fa2}>${xmlEscape(formulaTransform(xmlUnescape(f)))}</f>`;
    });
    // remove cached value of formula cells so the spreadsheet recalculates
    if (/<f\b/.test(inner)) {
      inner = inner.replace(/<v>[\s\S]*?<\/v>/, "");
      if (attr(a, "t") === "str" || attr(a, "t") === "e" || attr(a, "t") === "b") a = setAttr(a, "t", null);
    }
  }
  return `<c${a}>${inner}</c>`;
}

// ---------- workbook structure ----------
type SheetInfo = { name: string; path: string; relsPath: string };

async function readSheets(zip: JSZip): Promise<SheetInfo[]> {
  const wb = await zip.file("xl/workbook.xml")!.async("string");
  const rels = await zip.file("xl/_rels/workbook.xml.rels")!.async("string");
  const relMap = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attr(m[1], "Id");
    const target = attr(m[1], "Target");
    if (id && target) relMap.set(id, target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, ""));
  }
  const sheets: SheetInfo[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = xmlUnescape(attr(m[1], "name") || "");
    const rid = attr(m[1], "r:id");
    const p = rid ? relMap.get(rid) : undefined;
    if (p) {
      const dir = p.substring(0, p.lastIndexOf("/"));
      const file = p.substring(p.lastIndexOf("/") + 1);
      sheets.push({ name, path: p, relsPath: `${dir}/_rels/${file}.rels` });
    }
  }
  return sheets;
}

async function readSst(zip: JSZip): Promise<string[]> {
  const f = zip.file("xl/sharedStrings.xml");
  if (!f) return [];
  const xml = await f.async("string");
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOfSi(m[1]));
}

function mergesOf(sheetXml: string): string[] {
  return [...sheetXml.matchAll(/<mergeCell\s+ref="([^"]+)"\s*\/>/g)].map((m) => m[1]);
}

function colWidths(sheetXml: string): Map<number, number> {
  const map = new Map<number, number>();
  const def = Number(/defaultColWidth="([\d.]+)"/.exec(sheetXml)?.[1] || 8.43);
  for (const m of sheetXml.matchAll(/<col\b([^>]*)\/>/g)) {
    const min = Number(attr(m[1], "min"));
    const max = Number(attr(m[1], "max"));
    const w = Number(attr(m[1], "width") || def);
    const hidden = attr(m[1], "hidden") === "1";
    for (let i = min; i <= max; i++) map.set(i, hidden ? 0 : w);
  }
  (map as unknown as { def: number }).def = def;
  return map;
}

// ---------- detection ----------
export async function detectXlsx(buf: Buffer): Promise<DetectionResult> {
  const zip = await JSZip.loadAsync(buf);
  const sheets = await readSheets(zip);
  const sst = await readSst(zip);
  const fields: DetectedField[] = [];
  let itemsSuggestion: DetectionResult["items"] = null;

  for (const sh of sheets) {
    const xml = await zip.file(sh.path)?.async("string");
    if (!xml) continue;
    const sd = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] || "";
    const rows = parseRows(sd);
    const grid = new Map<string, { text: string | null; formula: string | null; number: string | null }>();
    for (const row of rows) for (const c of row.cells) grid.set(c.ref, cellText(c, sst));

    // header text lookup for a column above a row
    const headerFor = (col: string, row: number): string => {
      for (let r = row - 1; r >= Math.max(1, row - 4); r--) {
        const t = grid.get(`${col}${r}`)?.text;
        if (t && t.trim() && !/^\d+$/.test(t.trim())) return t.trim();
      }
      return "";
    };

    // 1) item row: a row whose text matches an item-name placeholder or {{item.*}}
    let itemRow: number | null = null;
    for (const row of rows) {
      for (const c of row.cells) {
        const t = grid.get(c.ref)?.text || "";
        if (/\{\{\s*item\./.test(t) || /\[\s*наименование\s+(работ|услуг|товар)/i.test(t)) {
          itemRow = row.r;
          break;
        }
      }
      if (itemRow) break;
    }

    for (const row of rows) {
      const isItemRow = row.r === itemRow;
      const rowTexts = row.cells.map((c) => grid.get(c.ref)?.text || "").join(" ").toLowerCase();
      const isTotalRow = /итого|всего|в том числе ндс/.test(rowTexts);
      for (const c of row.cells) {
        const ct = grid.get(c.ref)!;
        const text = ct.text;
        const base = { sheet: sh.name, ref: c.ref, row: c.row, col: c.col, text: text ?? ct.number ?? "", formula: ct.formula };
        if (isItemRow) {
          const header = headerFor(c.col, row.r).toLowerCase();
          let sug = "";
          if (text && /\{\{/.test(text)) sug = text;
          else if (text && /\[.*наименование/i.test(text)) sug = "{{item.name}}";
          else if (/сведени/.test(header)) sug = "{{item.report_info}}";
          else if (/номер по порядку|^№/.test(header)) sug = "{{item.index}}";
          else if (/номенкла/.test(header)) sug = "{{item.code}}";
          else if (/^код/.test(header)) sug = "{{item.code}}";
          else if (/дата выполнения/.test(header)) sug = "{{item.work_date}}";
          else if (/единица|^ед/.test(header)) sug = "{{item.unit}}";
          else if (/подлежит отпуску/.test(header)) sug = "{{item.qty_requested}}";
          else if (/отпущено/.test(header)) sug = "{{item.quantity}}";
          else if (/кол-?во|количество/.test(header)) sug = "{{item.quantity}}";
          else if (/цена/.test(header)) sug = "{{item.unit_price}}";
          else if (/сумма ндс/.test(header)) sug = "{{item.vat}}";
          else if (/ставка/.test(header)) sug = "{{item.vat_rate}}";
          else if (/акциз/.test(header)) sug = "{{item.excise}}";
          else if (/без ндс/.test(header)) sug = "{{item.amount_net}}";
          else if (/с ндс|всего стоимость|реализаци/.test(header)) sug = "{{item.amount_gross}}";
          else if (/сумма|стоимость/.test(header)) sug = "{{item.amount}}";
          if (text || ct.number !== null || ct.formula || sug) fields.push({ ...base, kind: "item", header, suggestion: sug });
          continue;
        }
        if (text && /\{\{.+?\}\}/.test(text)) {
          fields.push({ ...base, kind: "variable", suggestion: text });
          continue;
        }
        if (text) {
          const sug = suggestForText(text);
          if (sug !== null) {
            fields.push({ ...base, kind: "placeholder", suggestion: sug });
            continue;
          }
        }
        if (isTotalRow && (ct.number !== null || ct.formula)) {
          const header = headerFor(c.col, itemRow ?? row.r).toLowerCase();
          let sug = "";
          if (/ндс/.test(rowTexts) && !/итого/.test(rowTexts)) sug = "{{vat_amount}}";
          else if (/кол-?во|количество/.test(header)) sug = "{{total_quantity}}";
          else sug = "{{total_amount}}";
          fields.push({ ...base, kind: "total", suggestion: sug });
          continue;
        }
        if (ct.formula) fields.push({ ...base, kind: "formula", suggestion: "" });
      }
    }
    if (itemRow && !itemsSuggestion) {
      const columns: Record<string, string> = {};
      for (const f of fields) if (f.kind === "item" && f.sheet === sh.name && f.suggestion) columns[f.col!] = f.suggestion;
      itemsSuggestion = { sheet: sh.name, row: itemRow, columns };
    }
  }
  return { format: "xlsx", sheets: sheets.map((s) => s.name), fields, items: itemsSuggestion };
}

/** Build a default mapping from detection suggestions. */
export function mappingFromDetection(d: DetectionResult): TemplateMapping {
  const cells: Record<string, string> = {};
  for (const f of d.fields) {
    if (f.kind === "item") continue;
    if (f.suggestion && f.suggestion !== f.text) cells[`${f.sheet}!${f.ref}`] = f.suggestion;
  }
  return { format: "xlsx", cells, items: d.items ?? undefined, pdf: { fitWidth: true, onePage: true, orientation: "auto" } };
}

// ---------- render ----------
/** Max total height (pt) of item rows that still fits a readable single page. */
export const ONE_PAGE_MAX_ITEMS_HEIGHT = 260;

/** Font size (pt) of every cell style (cellXfs index). */
async function styleFontSizes(zip: JSZip): Promise<number[] & { def?: number }> {
  const styles = (await zip.file("xl/styles.xml")?.async("string")) || "";
  const fonts = [...(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)?.[1] || "").matchAll(/<font\b[^>]*?(?:\/>|>([\s\S]*?)<\/font>)/g)].map((m) => Number(/<sz\s+val="([\d.]+)"/.exec(m[1] || "")?.[1] || 11));
  const out: number[] & { def?: number } = [...(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || "").matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => fonts[Number(attr(m[1], "fontId") || 0)] ?? 11);
  out.def = fonts[0] ?? 11;
  return out;
}

function estimateRowHeight(text: string, widthChars: number, baseHt: number, fontPt = 10, defaultFontPt = 11): number {
  if (!text || widthChars <= 0) return baseHt;
  fontPt = Math.min(Math.max(fontPt, 6), 14);
  const cpl = charsPerLine(widthChars, fontPt, defaultFontPt);
  const lines = text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / cpl)), 0);
  const lineHt = fontPt * 1.3;
  return Math.max(baseHt, Math.ceil(lines * lineHt + 3));
}

export async function renderXlsx(buf: Buffer, mapping: TemplateMapping, ctx: RenderContext): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buf);
  const sheets = await readSheets(zip);
  const sst = await readSst(zip);
  const items = ctx.items.length ? ctx.items : [];
  const cellsMap = mapping.cells || {};
  const xfFont = await styleFontSizes(zip);
  const fontOf = (c: Cell) => xfFont[Number(attr(c.attrs, "s") || 0)] ?? 10;
  let workbookXml = await zip.file("xl/workbook.xml")!.async("string");

  for (const sh of sheets) {
    let xml = await zip.file(sh.path)?.async("string");
    if (!xml) continue;
    const sdMatch = /<sheetData>([\s\S]*?)<\/sheetData>|<sheetData\s*\/>/.exec(xml);
    if (!sdMatch) continue;
    const rows = parseRows(sdMatch[1] || "");

    // Determine item row on this sheet
    let itemRow: number | null = null;
    let itemCols: Record<string, string> = {};
    if (mapping.items && mapping.items.sheet === sh.name) {
      itemRow = mapping.items.row;
      itemCols = mapping.items.columns || {};
    } else if (!mapping.items) {
      // native {{item.*}} row
      for (const row of rows) {
        if (row.cells.some((c) => /\{\{\s*item\./.test(cellText(c, sst).text || ""))) {
          itemRow = row.r;
          break;
        }
      }
    }
    const n = itemRow ? Math.max(1, items.length) : 1;
    const by = itemRow ? n - 1 : 0;
    const shiftRow = (r: number) => (itemRow && r > itemRow ? r + by : r);
    const shiftF = (f: string) => (itemRow ? shiftRefsInFormula(f, itemRow, by) : f);

    const widths = colWidths(xml);
    const defW = (widths as unknown as { def: number }).def || 8.43;
    const merges = mergesOf(xml);
    const mergeWidth = (col: string, row: number): number => {
      const ci = colToNum(col);
      for (const m of merges) {
        const [a, b] = m.split(":");
        if (!b) continue;
        const s = splitRef(a);
        const e = splitRef(b);
        if (s.row <= row && e.row >= row && colToNum(s.col) === ci) {
          let w = 0;
          for (let i = colToNum(s.col); i <= colToNum(e.col); i++) w += widths.get(i) ?? defW;
          return w;
        }
      }
      return widths.get(ci) ?? defW;
    };

    const renderCellValue = (cell: Cell, expr: string, newRow: number, itemCtx?: Record<string, { text: string; number?: string }>) => {
      const sv = singleVar(expr);
      if (sv) {
        const v = itemCtx && sv.startsWith("item.") ? itemCtx[sv.slice(5)] : ctx.vars[sv];
        if (v && v.number !== undefined && v.number !== "") return buildCell(`${cell.col}${newRow}`, cell.attrs, { kind: "number", value: v.number });
      }
      const text = renderExpr(expr, ctx.vars, itemCtx);
      return buildCell(`${cell.col}${newRow}`, cell.attrs, text === "" ? { kind: "empty" } : { kind: "string", text });
    };

    // Static «Без договора» next to a «Договор» label: older mappings left it as text, so a contract entered in the
    // document never appeared. It is filled from the document (default value is the same «Без договора»).
    const mapsContract = Object.values(cellsMap).some((v) => /\{\{\s*contract\s*\}\}/.test(v));
    const contractCell = new Set<string>();
    if (!mapsContract) {
      for (const row of rows) {
        const texts = row.cells.map((c) => ({ c, t: (cellText(c, sst).text || "").trim() }));
        const label = texts.find((x) => /^договор/i.test(x.t));
        const val = texts.find((x) => /^без договора$/i.test(x.t) && label && colToNum(x.c.col) > colToNum(label.c.col));
        if (val) contractCell.add(val.c.ref);
      }
    }
    // A spare, empty item row right after the item row (formulas only) would print as an empty table row: hide it.
    const spareRow =
      itemRow && items.length
        ? rows.find((r) => r.r === itemRow! + 1 && r.cells.length > 0 && r.cells.every((c) => { const t = cellText(c, sst); return !t.text && t.number === null; }) && r.cells.some((c) => cellText(c, sst).formula))
        : undefined;

    const out: string[] = [];
    let itemsHeight = 0; // points taken by the item rows — decides whether "one page" is still readable
    for (const row of rows) {
      if (itemRow && row.r === itemRow) {
        for (let i = 0; i < n; i++) {
          const it = items[i];
          const itemCtx = it ? it : undefined;
          const newR = row.r + i;
          let maxHt = Number(attr(row.attrs, "ht") || 0) || 15;
          const cellsXml = row.cells.map((c) => {
            const ct = cellText(c, sst);
            const expr = itemCols[c.col] ?? (ct.text && /\{\{/.test(ct.text) ? ct.text : null);
            if (expr !== null && expr !== undefined) {
              if (!itemCtx) return buildCell(`${c.col}${newR}`, c.attrs, { kind: "empty" });
              const xmlc = renderCellValue(c, expr, newR, itemCtx);
              const txt = renderExpr(expr, ctx.vars, itemCtx);
              if (txt.length > 10) maxHt = Math.max(maxHt, estimateRowHeight(txt, mergeWidth(c.col, row.r), maxHt, fontOf(c), xfFont.def));
              return xmlc;
            }
            return rebuildCellRef(c, newR, (f) => retargetRowRefs(shiftF(f), row.r, i));
          });
          itemsHeight += maxHt;
          let a = setAttr(row.attrs, "r", String(newR));
          if (maxHt > (Number(attr(row.attrs, "ht") || 0) || 15)) {
            a = setAttr(a, "ht", String(maxHt));
            a = setAttr(a, "customHeight", "1");
          }
          a = setAttr(a, "spans", null);
          out.push(`<row${a}>${cellsXml.join("")}</row>`);
        }
        continue;
      }
      const newR = shiftRow(row.r);
      let rowHt = Number(attr(row.attrs, "ht") || 0) || 0;
      const cellsXml = row.cells.map((c) => {
        const key = `${sh.name}!${c.ref}`;
        let expr: string | undefined = cellsMap[key];
        if (expr === undefined && contractCell.has(c.ref)) expr = "{{contract}}";
        if (expr === undefined) {
          const t = cellText(c, sst).text;
          if (t && /\{\{.+?\}\}/.test(t)) expr = t;
        }
        if (expr !== undefined) {
          const txt = renderExpr(expr, ctx.vars);
          if (rowHt && txt.length > 15 && /wrap|\n/.test(txt + "wrap")) {
            rowHt = Math.max(rowHt, estimateRowHeight(txt, mergeWidth(c.col, row.r), rowHt, fontOf(c), xfFont.def));
          }
          return renderCellValue(c, expr, newR);
        }
        return rebuildCellRef(c, newR, shiftF);
      });
      let a = setAttr(row.attrs, "r", String(newR));
      if (rowHt && rowHt > Number(attr(row.attrs, "ht") || 0)) a = setAttr(a, "ht", String(rowHt));
      if (spareRow && row.r === spareRow.r) a = setAttr(a, "hidden", "1");
      out.push(`<row${a}>${cellsXml.join("")}</row>`);
    }
    xml = xml.replace(sdMatch[0], `<sheetData>${out.join("")}</sheetData>`);

    if (itemRow && by > 0) {
      // merges
      xml = xml.replace(/<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/, (_m, inner: string) => {
        const list: string[] = [];
        for (const mm of inner.matchAll(/<mergeCell\s+ref="([^"]+)"\s*\/>/g)) {
          const ref = mm[1];
          const [a, b] = ref.split(":");
          const s = splitRef(a);
          const e = splitRef(b || a);
          if (s.row === itemRow && e.row === itemRow) {
            for (let i = 0; i < n; i++) list.push(`${s.col}${itemRow + i}:${e.col}${itemRow + i}`);
          } else {
            const ns = s.row > itemRow! ? s.row + by : s.row;
            const ne = e.row >= itemRow! ? e.row + by : e.row;
            list.push(`${s.col}${ns}:${e.col}${ne}`);
          }
        }
        return `<mergeCells count="${list.length}">${list.map((r) => `<mergeCell ref="${r}"/>`).join("")}</mergeCells>`;
      });
      xml = xml.replace(/<dimension\s+ref="([^"]+)"/, (_m, r) => `<dimension ref="${shiftSqref(r, itemRow!, by)}"`);
      xml = xml.replace(/sqref="([^"]+)"/g, (_m, r) => `sqref="${shiftSqref(r, itemRow!, by)}"`);
      xml = xml.replace(/<hyperlink\b([^>]*?)ref="([^"]+)"/g, (_m, pre, r) => `<hyperlink${pre}ref="${shiftSqref(r, itemRow!, by)}"`);
      xml = xml.replace(/<brk\b([^>]*?)id="(\d+)"/g, (_m, pre, id) => `<brk${pre}id="${Number(id) > itemRow! ? Number(id) + by : id}"`);
      // drawings anchors
      const relsFile = zip.file(sh.relsPath);
      if (relsFile) {
        const rels = await relsFile.async("string");
        for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
          const type = attr(m[1], "Type") || "";
          if (!/\/drawing$/.test(type)) continue;
          const target = attr(m[1], "Target")!;
          const base = sh.path.substring(0, sh.path.lastIndexOf("/"));
          const dpath = normalizePath(`${base}/${target}`);
          const df = zip.file(dpath);
          if (!df) continue;
          let dxml = await df.async("string");
          dxml = dxml.replace(/<xdr:row>(\d+)<\/xdr:row>/g, (_mm, r) => {
            const r1 = Number(r) + 1; // 1-based
            return `<xdr:row>${r1 > itemRow! ? Number(r) + by : r}</xdr:row>`;
          });
          zip.file(dpath, dxml);
        }
      }
      // defined names (print areas etc.)
      workbookXml = workbookXml.replace(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g, (m, a, body) => {
        const decoded = xmlUnescape(body);
        if (!decoded.includes(sh.name) && !decoded.includes(`'${sh.name}'`)) return m;
        return `<definedName${a}>${xmlEscape(shiftRefsInFormula(decoded, itemRow!, by))}</definedName>`;
      });
    }

    // PDF/print fitting
    const pdf = mapping.pdf ? { ...mapping.pdf } : undefined;
    // "One page" squeezes long tables into unreadable text: past ~1/2 of an A4 page of item rows
    // the document flows onto further pages, still fitted to the page width.
    if (pdf?.onePage && itemsHeight > ONE_PAGE_MAX_ITEMS_HEIGHT) pdf.onePage = false;
    // On several pages the table header is repeated on every page (print titles).
    const sheetIdx = sheets.indexOf(sh);
    const hasTitles = new RegExp(`_xlnm\\.Print_Titles"[^>]*localSheetId="${sheetIdx}"`).test(workbookXml);
    if (pdf && !pdf.onePage && itemRow && !hasTitles) {
      const textAt = new Map<string, string>();
      for (const r of rows) for (const c of r.cells) textAt.set(c.ref, (cellText(c, sst).text || "").trim());
      let top = itemRow;
      for (const col of Object.keys(itemCols)) {
        for (let r = itemRow - 1; r >= Math.max(1, itemRow - 4); r--) {
          const t = textAt.get(`${col}${r}`) || "";
          if (t && !/^\d+$/.test(t)) top = Math.min(top, r);
        }
      }
      if (top < itemRow) {
        const q = `'${sh.name.replace(/'/g, "''")}'`;
        const dn = `<definedName name="_xlnm.Print_Titles" localSheetId="${sheetIdx}">${xmlEscape(`${q}!$${top}:$${itemRow - 1}`)}</definedName>`;
        if (/<definedNames>/.test(workbookXml)) workbookXml = workbookXml.replace("<definedNames>", `<definedNames>${dn}`);
        else workbookXml = workbookXml.replace(/<\/sheets>/, `</sheets><definedNames>${dn}</definedNames>`);
      }
    }
    if (pdf?.fitWidth) {
      if (/<sheetPr\b[^>]*\/>/.test(xml)) xml = xml.replace(/<sheetPr\b([^>]*)\/>/, `<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>`);
      else if (/<sheetPr\b/.test(xml)) {
        if (/<pageSetUpPr\b/.test(xml)) xml = xml.replace(/<pageSetUpPr\b([^>]*?)\/>/, (_m, a) => `<pageSetUpPr${setAttr(a, "fitToPage", "1")}/>`);
        else xml = xml.replace(/<sheetPr\b([^>]*)>/, `<sheetPr$1><pageSetUpPr fitToPage="1"/>`);
      } else xml = xml.replace(/<dimension\b|<sheetViews\b/, (m) => `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${m}`);
      const orientation = pdf.orientation && pdf.orientation !== "auto" ? pdf.orientation : null;
      if (/<pageSetup\b/.test(xml)) {
        xml = xml.replace(/<pageSetup\b([^>]*?)\/>/, (_m, a) => {
          let na = setAttr(a, "fitToWidth", "1");
          na = setAttr(na, "fitToHeight", pdf.onePage ? "1" : "0");
          if (!attr(na, "paperSize")) na = setAttr(na, "paperSize", "9");
          if (orientation) na = setAttr(na, "orientation", orientation);
          return `<pageSetup${na}/>`;
        });
      } else {
        const ps = `<pageSetup paperSize="9" fitToWidth="1" fitToHeight="${pdf.onePage ? 1 : 0}"${orientation ? ` orientation="${orientation}"` : ""}/>`;
        if (/<pageMargins\b[^>]*\/>/.test(xml)) xml = xml.replace(/(<pageMargins\b[^>]*\/>)/, `$1${ps}`);
        else xml = xml.replace(/<\/sheetData>/, `</sheetData>${ps}`);
      }
    }
    zip.file(sh.path, xml);
  }

  // Force full recalculation on open (formulas we kept have no cached value)
  if (/<calcPr\b/.test(workbookXml)) workbookXml = workbookXml.replace(/<calcPr\b([^>]*?)\/>/, (_m, a) => `<calcPr${setAttr(a, "fullCalcOnLoad", "1")}/>`);
  else workbookXml = workbookXml.replace(/<\/workbook>/, `<calcPr fullCalcOnLoad="1"/></workbook>`);
  zip.file("xl/workbook.xml", workbookXml);
  // calcChain would reference stale cells
  if (zip.file("xl/calcChain.xml")) {
    zip.remove("xl/calcChain.xml");
    const ct = await zip.file("[Content_Types].xml")!.async("string");
    zip.file("[Content_Types].xml", ct.replace(/<Override[^>]*calcChain[^>]*\/>/, ""));
    const wr = await zip.file("xl/_rels/workbook.xml.rels")!.async("string");
    zip.file("xl/_rels/workbook.xml.rels", wr.replace(/<Relationship[^>]*calcChain[^>]*\/>/, ""));
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

function normalizePath(p: string): string {
  const parts: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Plain-text preview of the first sheet (used for search/import heuristics). */
export async function xlsxText(buf: Buffer, maxRows = 200): Promise<string[][]> {
  const zip = await JSZip.loadAsync(buf);
  const sheets = await readSheets(zip);
  const sst = await readSst(zip);
  if (!sheets[0]) return [];
  const xml = (await zip.file(sheets[0].path)?.async("string")) || "";
  const sd = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] || "";
  return parseRows(sd)
    .slice(0, maxRows)
    .map((r) => r.cells.map((c) => {
      const t = cellText(c, sst);
      return t.text ?? t.number ?? "";
    }));
}

// ---------- inspection (checks before generation) ----------
export type InspectedCell = { sheet: string; ref: string; text: string; widthChars: number; heightPt: number; wrap: boolean; fontPt: number; defaultFontPt: number; merged: boolean; roomChars: number };

/** Read every text cell of a workbook with the room it has on the page (merged width/height, wrap, font). */
export async function inspectXlsx(buf: Buffer): Promise<InspectedCell[]> {
  const zip = await JSZip.loadAsync(buf);
  const sheets = await readSheets(zip);
  const sst = await readSst(zip);
  const styles = (await zip.file("xl/styles.xml")?.async("string")) || "";
  const fonts = [...(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)?.[1] || "").matchAll(/<font\b[^>]*?(?:\/>|>([\s\S]*?)<\/font>)/g)].map((m) => Number(/<sz\s+val="([\d.]+)"/.exec(m[1] || "")?.[1] || 11));
  const xfs = [...(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || "").matchAll(/<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/g)].map((m) => ({
    font: fonts[Number(attr(m[1], "fontId") || 0)] ?? 11,
    def: fonts[0] ?? 11,
    wrap: /wrapText="(1|true)"/.test(m[2] || ""),
  }));
  const out: InspectedCell[] = [];
  for (const sh of sheets) {
    const xml = await zip.file(sh.path)?.async("string");
    if (!xml) continue;
    const rows = parseRows(/<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] || "");
    const widths = colWidths(xml);
    const defW = (widths as unknown as { def: number }).def || 8.43;
    const defH = Number(/defaultRowHeight="([\d.]+)"/.exec(xml)?.[1] || 15);
    const heights = new Map<number, number>();
    for (const r of rows) heights.set(r.r, Number(attr(r.attrs, "ht") || 0) || defH);
    const merges = mergesOf(xml).map((m) => {
      const [a, b] = m.split(":");
      const s = splitRef(a);
      const e = splitRef(b || a);
      return { s, e };
    });
    const dimEnd = /<dimension\s+ref="[A-Z]+\d+:([A-Z]+)\d+"/.exec(xml)?.[1];
    const maxCol = dimEnd ? colToNum(dimEnd) : 50;
    for (const row of rows) {
      const filled = row.cells.filter((c) => (cellText(c, sst).text || "").trim() || cellText(c, sst).number !== null).map((c) => colToNum(c.col));
      for (const c of row.cells) {
        const t = cellText(c, sst).text;
        if (!t || !t.trim()) continue;
        const m = merges.find((x) => x.s.row === c.row && x.s.col === c.col);
        let w = 0;
        let h = 0;
        const c0 = colToNum(c.col);
        const c1 = m ? colToNum(m.e.col) : c0;
        for (let i = c0; i <= c1; i++) w += widths.get(i) ?? defW;
        const r1 = m ? m.e.row : c.row;
        for (let r = c.row; r <= r1; r++) h += heights.get(r) ?? defH;
        const xf = xfs[Number(attr(c.attrs, "s") || 0)] || { font: 11, wrap: false, def: fonts[0] ?? 11 };
        // a plain (not merged, not wrapped) cell spills over empty neighbours on the right
        let room = w;
        if (!m && !xf.wrap) {
          const next = filled.filter((x) => x > c0).sort((a, b) => a - b)[0] ?? maxCol + 1;
          const coveredByMerge = (col: number) => merges.some((x) => x.s.row <= c.row && x.e.row >= c.row && colToNum(x.s.col) <= col && colToNum(x.e.col) >= col);
          room = 0;
          for (let i = c0; i < next && i <= maxCol; i++) {
            if (i > c0 && coveredByMerge(i)) break;
            room += widths.get(i) ?? defW;
          }
        }
        out.push({ sheet: sh.name, ref: c.ref, text: t, widthChars: w, heightPt: h, wrap: xf.wrap, fontPt: xf.font, defaultFontPt: xf.def, merged: Boolean(m), roomChars: room });
      }
    }
  }
  return out;
}

/**
 * Characters per line that fit into a cell. Column widths are counted in digits of the workbook's default
 * font (≈7 px at 11 pt); an average Cyrillic character takes ≈0.55 em. A small reserve covers word wrapping.
 */
export function charsPerLine(widthChars: number, fontPt: number, defaultFontPt = 11): number {
  const px = widthChars * 7 * (Math.min(Math.max(defaultFontPt, 6), 14) / 11);
  const charPx = 0.733 * Math.min(Math.max(fontPt, 6), 14);
  return Math.max(3, Math.floor((px / charPx) * 0.92));
}
