import { z } from "zod";
import { q, q1 } from "./db";
import { audit } from "./audit";
import { notFound } from "./http";

const s = (max = 500) => z.string().trim().max(max).default("");

export const companySchema = z.object({
  full_name: z.string().trim().min(1, "Укажите полное наименование").max(500),
  short_name: z.string().trim().min(1, "Укажите краткое наименование").max(200),
  nickname: s(100),
  legal_form: z.enum(["ИП", "ТОО", "АО", "ФЛ", "Другое"]).default("ИП"),
  bin: z.string().trim().regex(/^(\d{12})?$/, "ИИН/БИН — 12 цифр").default(""),
  legal_address: s(),
  actual_address: s(),
  phone: s(100),
  email: z.union([z.literal(""), z.string().trim().email("Некорректный email")]).default(""),
  bank_name: s(200),
  bik: z.string().trim().max(20).default(""),
  iik: z.string().trim().max(40).default(""),
  kbe: z.string().trim().max(5).default(""),
  knp: z.string().trim().max(5).default(""),
  director_name: s(200),
  director_position: s(200),
  signer_name: s(200),
  signer_basis: s(300),
  vat_payer: z.boolean().default(false),
  vat_rate: z.coerce.number().min(0).max(100).default(0),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#2563eb"),
  drive_layout: z.enum(["deal_folder", "type_folders", "flat"]).default("deal_folder"),
  deal_folder_pattern: z.string().trim().min(1).max(200).default("№{number} — {client}"),
  file_name_pattern: z.string().trim().min(1).max(200).default("{type} №{number} от {date} - {client}"),
  allow_create_folders: z.boolean().default(false),
  type_folders: z.record(z.string(), z.object({ id: z.string(), name: z.string() })).default({}),
  archived: z.boolean().default(false),
  // additional bank accounts; the main one is bank_name/bik/iik above (used in documents)
  bank_accounts: z
    .array(z.object({ bank_name: s(200), bik: z.string().trim().max(20).default(""), iik: z.string().trim().max(40).default(""), note: s(200) }))
    .max(10)
    .default([]),
});
export type CompanyInput = z.infer<typeof companySchema>;

const COLS = Object.keys(companySchema.shape);

export async function listCompanies(includeArchived = false) {
  return q(
    `SELECT c.*, (SELECT count(*) FROM documents d WHERE d.company_id=c.id)::int AS documents_count
     FROM companies c ${includeArchived ? "" : "WHERE NOT archived"} ORDER BY short_name`,
  );
}

export async function getCompany(id: string) {
  const c = await q1("SELECT * FROM companies WHERE id=$1", [id]);
  if (!c) throw notFound("Компания не найдена");
  return c;
}

export async function createCompany(input: unknown, userId: string) {
  const d = companySchema.parse(input);
  const vals = COLS.map((k) => (k === "type_folders" || k === "bank_accounts" ? JSON.stringify(d[k]) : (d as Record<string, unknown>)[k]));
  const row = await q1<{ id: string }>(
    `INSERT INTO companies(${COLS.join(",")}) VALUES (${COLS.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
    vals,
  );
  await audit(userId, "company.create", "company", row!.id, { short_name: d.short_name });
  return row;
}

export async function updateCompany(id: string, input: unknown, userId: string) {
  await getCompany(id);
  const d = companySchema.parse(input);
  const vals = COLS.map((k) => (k === "type_folders" || k === "bank_accounts" ? JSON.stringify(d[k]) : (d as Record<string, unknown>)[k]));
  const row = await q1(
    `UPDATE companies SET ${COLS.map((k, i) => `${k}=$${i + 2}`).join(",")}, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, ...vals],
  );
  await audit(userId, "company.update", "company", id, { short_name: d.short_name, bin: d.bin, iik: d.iik });
  return row;
}

export async function setCompanyLogo(id: string, fileId: string | null, userId: string) {
  await q("UPDATE companies SET logo_file_id=$2, updated_at=now() WHERE id=$1", [id, fileId]);
  await audit(userId, "company.logo", "company", id, { fileId });
}

export async function setCompanyDriveFolder(id: string, folderId: string | null, folderName: string | null, userId: string) {
  await q("UPDATE companies SET drive_folder_id=$2, drive_folder_name=$3, updated_at=now() WHERE id=$1", [id, folderId, folderName]);
  await audit(userId, "company.drive_folder", "company", id, { folderId, folderName });
}
