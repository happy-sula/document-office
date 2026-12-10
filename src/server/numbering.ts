import type { PoolClient } from "pg";
import { q, q1, type Queryable } from "./db";

export type Sequence = {
  id: string;
  company_id: string;
  doc_type: string;
  prefix: string;
  suffix: string;
  pad_length: number;
  start_number: number;
  next_number: number;
  yearly_reset: boolean;
  current_year: number;
  shared_with: string | null;
};

export function formatNumber(seq: Pick<Sequence, "prefix" | "suffix" | "pad_length">, n: number): string {
  const body = seq.pad_length > 0 ? String(n).padStart(seq.pad_length, "0") : String(n);
  return `${seq.prefix}${body}${seq.suffix}`;
}

async function getOrCreateSeq(companyId: string, docType: string, c: Queryable): Promise<Sequence> {
  await q(
    "INSERT INTO number_sequences(company_id, doc_type) VALUES ($1,$2) ON CONFLICT (company_id, doc_type) DO NOTHING",
    [companyId, docType],
    c,
  );
  const s = await q1<Sequence>("SELECT * FROM number_sequences WHERE company_id=$1 AND doc_type=$2", [companyId, docType], c);
  return s!;
}

/** Resolve the effective sequence (follows shared_with one level). */
async function effectiveSeq(companyId: string, docType: string, c: Queryable): Promise<Sequence> {
  const s = await getOrCreateSeq(companyId, docType, c);
  if (s.shared_with && s.shared_with !== docType) return getOrCreateSeq(companyId, s.shared_with, c);
  return s;
}

/** Preview the next number without reserving it. */
export async function peekNumber(companyId: string, docType: string, year: number): Promise<string> {
  const s = await effectiveSeq(companyId, docType, (await import("./db")).pool());
  const n = s.yearly_reset && s.current_year !== year ? s.start_number : Math.max(s.next_number, s.start_number);
  return formatNumber(s, n);
}

/**
 * Atomically reserve the next number (SELECT … FOR UPDATE). Numbers are never
 * reused: cancelled documents keep theirs, and the counter only moves forward.
 */
export async function reserveNumber(c: PoolClient, companyId: string, docType: string, year: number): Promise<{ number: string; n: number }> {
  const base = await effectiveSeq(companyId, docType, c);
  const s = (await q1<Sequence>("SELECT * FROM number_sequences WHERE id=$1 FOR UPDATE", [base.id], c))!;
  let n = s.yearly_reset && s.current_year !== year ? s.start_number : Math.max(s.next_number, s.start_number);
  // skip numbers already taken (e.g. entered manually)
  for (let guard = 0; guard < 10000; guard++) {
    const num = formatNumber(s, n);
    const taken = await q1(
      "SELECT 1 FROM documents WHERE company_id=$1 AND doc_type=$2 AND doc_year=$3 AND number=$4 AND source='site'",
      [companyId, docType, year, num],
      c,
    );
    if (!taken) break;
    n++;
  }
  await q("UPDATE number_sequences SET next_number=$2, current_year=$3 WHERE id=$1", [s.id, n + 1, s.yearly_reset ? year : s.current_year], c);
  return { number: formatNumber(s, n), n };
}

/** After a manual number, push the counter forward if needed so it is never handed out again. */
export async function noteManualNumber(c: PoolClient, companyId: string, docType: string, number: string, year: number) {
  const base = await effectiveSeq(companyId, docType, c);
  const s = (await q1<Sequence>("SELECT * FROM number_sequences WHERE id=$1 FOR UPDATE", [base.id], c))!;
  const m = new RegExp(`^${escapeRe(s.prefix)}0*(\\d+)${escapeRe(s.suffix)}$`).exec(number);
  if (!m) return;
  const n = Number(m[1]);
  if (s.yearly_reset && s.current_year !== year) return;
  if (n >= s.next_number) await q("UPDATE number_sequences SET next_number=$2 WHERE id=$1", [s.id, n + 1], c);
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function listSequences(companyId: string) {
  return q<Sequence>("SELECT * FROM number_sequences WHERE company_id=$1 ORDER BY doc_type", [companyId]);
}
