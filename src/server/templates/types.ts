export type VarValue = { text: string; number?: string };
export type VarMap = Record<string, VarValue>;

export type RenderContext = {
  vars: VarMap;
  items: VarMap[]; // keys without "item." prefix
};

export type TemplateMapping = {
  format: "xlsx" | "docx" | "pdf";
  /** XLSX: "<sheet>!<A1>" -> expression with {{vars}} */
  cells?: Record<string, string>;
  /** XLSX: repeated item row */
  items?: { sheet: string; row: number; columns: Record<string, string> };
  /** DOCX: literal text -> expression */
  replacements?: { find: string; expr: string }[];
  pdf?: { fitWidth?: boolean; onePage?: boolean; orientation?: "auto" | "portrait" | "landscape" };
};

export type DetectedField = {
  sheet?: string;
  ref?: string;
  row?: number;
  col?: string;
  text: string;
  formula?: string | null;
  header?: string;
  kind: "placeholder" | "variable" | "item" | "total" | "formula" | "docx_placeholder" | "docx_variable";
  suggestion: string;
};

export type DetectionResult = {
  format: "xlsx" | "docx" | "pdf";
  sheets?: string[];
  fields: DetectedField[];
  items: { sheet: string; row: number; columns: Record<string, string> } | null;
  docxLoops?: string[];
};
