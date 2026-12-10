/**
 * DOCX template engine: docxtemplater ({{var}}, {{#items}}…{{/items}}) plus
 * literal-text replacements (e.g. "[Наименование заказчика]" -> "{{client_name}}")
 * applied across run boundaries without touching run formatting.
 */
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import type { RenderContext, TemplateMapping, DetectionResult, DetectedField } from "./types";
import { suggestForText } from "./expr";
import { xmlEscape, xmlUnescape } from "./xlsx";

const PART_RE = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;

function parts(zip: PizZip): string[] {
  return Object.keys(zip.files).filter((n) => PART_RE.test(n));
}

type TNode = { start: number; end: number; text: string; open: string };

function paragraphTexts(xml: string): string[] {
  const out: string[] = [];
  for (const p of xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)) {
    let s = "";
    for (const t of p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)) s += xmlUnescape(t[1]);
    if (s.trim()) out.push(s);
  }
  return out;
}

/** Replace literal text inside each paragraph, even when split into several runs. */
export function replaceAcrossRuns(xml: string, find: string, replacement: string): string {
  if (!find) return xml;
  return xml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (para) => {
    const nodes: TNode[] = [];
    const re = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    let full = "";
    while ((m = re.exec(para))) {
      const text = xmlUnescape(m[2]);
      nodes.push({ start: m.index, end: m.index + m[0].length, text, open: m[1] });
      full += text;
    }
    if (!full.includes(find)) return para;
    // per-node new text
    const newTexts = nodes.map((n) => n.text);
    let searchFrom = 0;
    let guard = 0;
    while (guard++ < 100) {
      const joined = newTexts.join("");
      const idx = joined.indexOf(find, searchFrom);
      if (idx < 0) break;
      // locate nodes
      let pos = 0;
      let first = -1;
      let remaining = find.length;
      for (let i = 0; i < newTexts.length && remaining > 0; i++) {
        const t = newTexts[i];
        const nStart = pos;
        const nEnd = pos + t.length;
        pos = nEnd;
        if (nEnd <= idx) continue;
        const from = Math.max(idx, nStart) - nStart;
        const to = Math.min(idx + find.length, nEnd) - nStart;
        if (first < 0) {
          first = i;
          newTexts[i] = t.slice(0, from) + replacement + t.slice(to);
        } else {
          newTexts[i] = t.slice(0, from) + t.slice(to);
        }
        remaining -= to - from;
      }
      searchFrom = idx + replacement.length;
    }
    // rebuild paragraph
    let out = "";
    let last = 0;
    nodes.forEach((n, i) => {
      out += para.slice(last, n.start);
      const open = /xml:space=/.test(n.open) ? n.open : n.open.replace("<w:t", '<w:t xml:space="preserve"');
      out += `${open}${xmlEscape(newTexts[i])}</w:t>`;
      last = n.end;
    });
    out += para.slice(last);
    return out;
  });
}

export async function detectDocx(buf: Buffer): Promise<DetectionResult> {
  const zip = new PizZip(buf);
  const fields: DetectedField[] = [];
  const loops = new Set<string>();
  const seen = new Set<string>();
  for (const p of parts(zip)) {
    const xml = zip.file(p)!.asText();
    for (const text of paragraphTexts(xml)) {
      for (const m of text.matchAll(/\{\{\s*([#/^]?)\s*([\w.]+)\s*\}\}/g)) {
        if (m[1] === "#") loops.add(m[2]);
        const key = "v:" + m[0];
        if (!seen.has(key)) {
          seen.add(key);
          fields.push({ kind: "docx_variable", text: m[0], suggestion: m[0] });
        }
      }
      // bracket placeholders and blanks
      const candidates = [...text.matchAll(/\[[^\]\n]{1,80}\]|№\s*_{2,}|_{1,2}\.\s?_{1,2}\.\s?_{2,4}/g)].map((m) => m[0]);
      for (const c of candidates) {
        if (seen.has("p:" + c)) continue;
        seen.add("p:" + c);
        const sug = suggestForText(c);
        fields.push({ kind: "docx_placeholder", text: c, suggestion: sug && sug !== c ? sug : "" });
      }
    }
  }
  return { format: "docx", fields, items: null, docxLoops: [...loops] };
}

export function docxMappingFromDetection(d: DetectionResult): TemplateMapping {
  return {
    format: "docx",
    replacements: d.fields.filter((f) => f.kind === "docx_placeholder" && f.suggestion).map((f) => ({ find: f.text, expr: f.suggestion })),
  };
}

function dottedParser(tag: string) {
  const t = tag.trim();
  return {
    get(scope: unknown) {
      if (t === ".") return scope;
      let cur: unknown = scope;
      for (const k of t.split(".")) {
        if (cur === null || cur === undefined) return undefined;
        cur = (cur as Record<string, unknown>)[k];
      }
      return cur;
    },
  };
}

export async function renderDocx(buf: Buffer, mapping: TemplateMapping, ctx: RenderContext): Promise<Buffer> {
  const zip = new PizZip(buf);
  // 1) literal replacements -> {{expressions}}
  const reps = (mapping.replacements || []).filter((r) => r.find);
  if (reps.length) {
    for (const p of parts(zip)) {
      let xml = zip.file(p)!.asText();
      for (const r of reps) xml = replaceAcrossRuns(xml, r.find, r.expr);
      zip.file(p, xml);
    }
  }
  // 2) docxtemplater
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ctx.vars)) data[k] = v.text;
  data.items = ctx.items.map((it) => {
    const o: Record<string, string> = {};
    for (const [k, v] of Object.entries(it)) o[k] = v.text;
    return { ...o, item: o };
  });
  const doc = new Docxtemplater(zip, {
    delimiters: { start: "{{", end: "}}" },
    paragraphLoop: true,
    linebreaks: true,
    parser: dottedParser,
    nullGetter: () => "",
  });
  try {
    doc.render(data);
  } catch (e) {
    const err = e as { properties?: { errors?: { properties?: { explanation?: string } }[] } };
    const msgs = err.properties?.errors?.map((x) => x.properties?.explanation).filter(Boolean);
    throw new Error("Ошибка в шаблоне DOCX: " + (msgs?.length ? msgs.join("; ") : (e as Error).message));
  }
  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
}

export async function docxText(buf: Buffer): Promise<string> {
  const zip = new PizZip(buf);
  const xml = zip.file("word/document.xml")?.asText() || "";
  return paragraphTexts(xml).join("\n");
}
