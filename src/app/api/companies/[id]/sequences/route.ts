import { z } from "zod";
import { api, body } from "@/server/http";
import { q } from "@/server/db";
import { listSequences, formatNumber } from "@/server/numbering";
import { audit } from "@/server/audit";
import { DOC_TYPE_IDS } from "@/lib/doctypes";

export const GET = api(async (_req, { params }) => {
  const rows = await listSequences(params.id);
  return DOC_TYPE_IDS.map((t) => {
    const s = rows.find((r) => r.doc_type === t);
    const seq = s || { prefix: "", suffix: "", pad_length: 0, start_number: 1, next_number: 1, yearly_reset: false, shared_with: null };
    return { doc_type: t, ...seq, preview: formatNumber(seq, Math.max(seq.next_number, seq.start_number)) };
  });
});

const schema = z.object({
  doc_type: z.enum(DOC_TYPE_IDS),
  prefix: z.string().max(20).default(""),
  suffix: z.string().max(20).default(""),
  pad_length: z.coerce.number().int().min(0).max(10).default(0),
  start_number: z.coerce.number().int().min(1).max(10_000_000).default(1),
  next_number: z.coerce.number().int().min(1).max(10_000_000),
  yearly_reset: z.boolean().default(false),
  shared_with: z.enum(DOC_TYPE_IDS).nullable().default(null),
});

export const PUT = api(async (req, { params, user }) => {
  const d = schema.parse(await body(req));
  await q(
    `INSERT INTO number_sequences(company_id, doc_type, prefix, suffix, pad_length, start_number, next_number, yearly_reset, shared_with)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (company_id, doc_type) DO UPDATE SET prefix=$3, suffix=$4, pad_length=$5, start_number=$6, next_number=$7, yearly_reset=$8, shared_with=$9`,
    [params.id, d.doc_type, d.prefix, d.suffix, d.pad_length, d.start_number, d.next_number, d.yearly_reset, d.shared_with === d.doc_type ? null : d.shared_with],
  );
  await audit(user.id, "numbering.update", "company", params.id, d);
  return { ok: true };
});
