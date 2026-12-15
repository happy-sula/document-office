/**
 * Integration tests against a real PostgreSQL. Run with:
 *   TEST_DATABASE_URL=postgres://...  TEST_ADMIN_DATABASE_URL=postgres://.../postgres  npx vitest run tests/integration.test.ts
 * The test creates and drops its own databases (it never touches the database from DATABASE_URL).
 * Optional: TEST_AVR_TEMPLATE=/path/to/template.xlsx (otherwise a generated template is used).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { Pool } from "pg";
import JSZip from "jszip";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const run = ADMIN ? describe : describe.skip;
const DB = "bo_it_" + process.pid;
const DB2 = DB + "_restore";
const urlFor = (name: string) => ADMIN!.replace(/\/[^/?]*(\?|$)/, `/${name}$1`);

let M: typeof import("../src/server/migrations.generated");
let documents: typeof import("../src/server/documents");
let finance: typeof import("../src/server/finance");
let clients: typeof import("../src/server/clients");
let backup: typeof import("../src/server/backup");
let db: typeof import("../src/server/db");
let perms: typeof import("../src/server/permissions");
let users: typeof import("../src/server/users");

const ids: Record<string, string> = {};

async function simpleXlsxTemplate(): Promise<Buffer> {
  // minimal workbook with placeholders and an item row
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Лист1" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
  const cell = (r: string, t: string) => `<c r="${r}" t="inlineStr"><is><t>${t}</t></is></c>`;
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
      `<row r="1">${cell("A1", "Счёт №{{document_number}} от {{document_date}}")}</row>` +
      `<row r="2">${cell("A2", "{{client_name}}")}</row>` +
      `<row r="3">${cell("A3", "{{item.name}}")}${cell("B3", "{{item.amount}}")}</row>` +
      `<row r="4">${cell("A4", "Итого: {{total_amount}}")}</row>` +
      `</sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

run("Document Office — integration", () => {
  let admin: Pool;
  let p2: Pool;
  beforeAll(async () => {
    admin = new Pool({ connectionString: ADMIN });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`DROP DATABASE IF EXISTS ${DB2}`);
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.query(`CREATE DATABASE ${DB2}`);
    process.env.DATABASE_URL = urlFor(DB);
    M = await import("../src/server/migrations.generated");
    // 1) the production state before this change: migrations 001+002 and legacy data
    const legacy = new Pool({ connectionString: urlFor(DB) });
    for (const m of M.MIGRATIONS.filter((x) => x.name < "003")) await legacy.query(m.sql);
    await legacy.query("CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    await legacy.query("INSERT INTO schema_migrations(name) VALUES ('001_init.sql'),('002_files_in_db.sql')");
    const u = await legacy.query("INSERT INTO users(email,name,password_hash,role) VALUES ('owner@x.kz','Владелец','h','admin'),('u@x.kz','Пользователь','h','user') RETURNING id, role");
    ids.owner = u.rows.find((r) => r.role === "admin").id;
    ids.legacyUser = u.rows.find((r) => r.role === "user").id;
    const co = await legacy.query(
      "INSERT INTO companies(full_name, short_name, bin, legal_address, iik) VALUES ('ИП 13 Sep','ИП 13 Sep','040913501254','Талгар','KZ00'),('ИП Маткерим','ИП Маткерим','970921300850','Алматы','KZ21') RETURNING id",
    );
    ids.co1 = co.rows[0].id;
    ids.co2 = co.rows[1].id;
    const d = await legacy.query(
      `INSERT INTO documents(company_id, doc_type, number, number_int, doc_year, doc_date, status, payment_status, total, client_name, source)
       VALUES ($1,'invoice','105',105,2026,'2026-11-01','paid','paid',50000,'ТОО Старый','drive_import') RETURNING id`,
      [ids.co1],
    );
    ids.legacyDoc = d.rows[0].id;
    await legacy.end();
    db = await import("../src/server/db");
    documents = await import("../src/server/documents");
    finance = await import("../src/server/finance");
    clients = await import("../src/server/clients");
    backup = await import("../src/server/backup");
    perms = await import("../src/server/permissions");
    users = await import("../src/server/users");
    await db.ensureMigrated();
  }, 60_000);

  afterAll(async () => {
    await db?.pool().end();
    await p2?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`DROP DATABASE IF EXISTS ${DB2} WITH (FORCE)`);
    await admin.end();
  });

  it("migration keeps existing data and converts roles", async () => {
    const us = await db.q<{ id: string; role: string }>("SELECT id, role FROM users");
    expect(us.find((x) => x.id === ids.owner)!.role).toBe("owner");
    expect(us.find((x) => x.id === ids.legacyUser)!.role).toBe("manager");
    const d = await db.q1<{ number: string; status: string; payment_status: string; manual_paid_reason: string }>("SELECT * FROM documents WHERE id=$1", [ids.legacyDoc]);
    expect(d!.number).toBe("105");
    expect(d!.status).toBe("paid");
    expect(d!.payment_status).toBe("paid");
    expect(d!.manual_paid_reason).toMatch(/до введения/);
  });

  it("clients: search by BIN, duplicate BIN blocked", async () => {
    const c = (await clients.createClient({ name: "ТОО «Очень длинное наименование заказчика для проверки переноса строк в документах и таблицах»", bin: "123456789012", address: "г. Алматы" }, ids.owner))!;
    ids.client = c.id;
    await expect(clients.createClient({ name: "Дубль", bin: "123456789012" }, ids.owner)).rejects.toThrow(/уже есть/);
    expect((await clients.listClients("1234567890")).length).toBe(1);
  });

  it("documents: unique numbers under concurrent generation, АВР keeps the invoice number", async () => {
    const tplBuf = process.env.TEST_AVR_TEMPLATE && fs.existsSync(process.env.TEST_AVR_TEMPLATE) ? fs.readFileSync(process.env.TEST_AVR_TEMPLATE) : await simpleXlsxTemplate();
    const { createTemplate } = await import("../src/server/templatesService");
    ids.tInv = (await createTemplate({ buf: await simpleXlsxTemplate(), filename: "inv.xlsx", meta: { name: "Счёт", doc_type: "invoice", company_id: ids.co1, is_default: true }, userId: ids.owner }))!.id as string;
    ids.tAvr = (await createTemplate({ buf: tplBuf, filename: "avr.xlsx", meta: { name: "АВР", doc_type: "avr", company_id: ids.co1, is_default: true }, userId: ids.owner }))!.id as string;
    await db.q("INSERT INTO number_sequences(company_id, doc_type, next_number) VALUES ($1,'invoice',111) ON CONFLICT (company_id, doc_type) DO UPDATE SET next_number=111", [ids.co1]);
    await db.q("INSERT INTO number_sequences(company_id, doc_type, shared_with) VALUES ($1,'avr','invoice') ON CONFLICT DO NOTHING", [ids.co1]);
    const drafts = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        documents.saveDraft(null, { company_id: ids.co1, doc_type: "invoice", template_id: ids.tInv, client_id: ids.client, date: "2026-12-14", items: [{ name: `Услуга ${i}`, unit: "шт", quantity: "2", unit_price: "25000" }] }, ids.owner),
      ),
    );
    const nums = await Promise.all(drafts.map((d) => documents.finalizeDocument(d.id, ids.owner)));
    const set = new Set(nums.map((n) => n.number));
    expect(set.size).toBe(6);
    expect([...set].map(Number).sort((a, b) => a - b)).toEqual([111, 112, 113, 114, 115, 116]);
    ids.inv = drafts[0].id;
    const inv = await db.q1<{ total: string; number: string }>("SELECT total::text, number FROM documents WHERE id=$1", [ids.inv]);
    expect(inv!.total).toBe("50000.00");
    // repeated finalize is rejected (no double creation)
    await expect(documents.finalizeDocument(ids.inv, ids.owner)).rejects.toThrow(/уже сформирован/);
    // АВР on the basis of the invoice: same number, default work date "-"
    const avr = await documents.copyDocument(ids.inv, ids.owner, "avr");
    const avrRow = await db.q1<{ data: { number_requested: string } }>("SELECT data FROM documents WHERE id=$1", [avr.id]);
    expect(avrRow!.data.number_requested).toBe(inv!.number);
    const r = await documents.finalizeDocument(avr.id, ids.owner);
    expect(r.number).toBe(inv!.number);
    ids.avr = avr.id;
  });

  it("payments: partial, full, overpayment, refund, cancel; manual 'paid' needs a reason", async () => {
    const st = async () => db.q1<{ status: string; payment_status: string; paid_amount: string }>("SELECT status, payment_status, paid_amount::text FROM documents WHERE id=$1", [ids.inv]);
    await expect(documents.setStatus(ids.inv, { status: "paid" }, ids.owner)).rejects.toThrow(/регистрацией платежа/);
    await finance.registerPayment({ document_id: ids.inv, amount: "20000", paid_at: "2026-12-14", method: "kaspi", reference: "K-1" }, ids.owner);
    expect(await st()).toMatchObject({ payment_status: "partial", paid_amount: "20000.00", status: "created" });
    // duplicate submit of the same payment is blocked
    await expect(finance.registerPayment({ document_id: ids.inv, amount: "20000", paid_at: "2026-12-14", method: "kaspi", reference: "K-1" }, ids.owner)).rejects.toThrow();
    const p2r = await finance.registerPayment({ document_id: ids.inv, amount: "30000", paid_at: "2026-12-15" }, ids.owner);
    expect(await st()).toMatchObject({ payment_status: "paid", status: "paid", paid_amount: "50000.00" });
    await finance.registerPayment({ document_id: ids.inv, amount: "1000", paid_at: "2026-12-15" }, ids.owner);
    expect((await st())!.payment_status).toBe("overpaid");
    await finance.registerPayment({ document_id: ids.inv, kind: "refund", amount: "1000", paid_at: "2026-12-16" }, ids.owner);
    expect(await st()).toMatchObject({ payment_status: "paid", paid_amount: "50000.00" });
    await expect(finance.registerPayment({ document_id: ids.inv, kind: "refund", amount: "999999", paid_at: "2026-12-16" }, ids.owner)).rejects.toThrow(/больше/);
    await expect(finance.cancelPayment(p2r.id, "", ids.owner)).rejects.toThrow(/причину/);
    await finance.cancelPayment(p2r.id, "ошибочный платёж", ids.owner);
    expect(await st()).toMatchObject({ payment_status: "partial", status: "awaiting_payment", paid_amount: "20000.00" });
    // manual confirmation
    await expect(finance.setManualPaid(ids.inv, true, " ", ids.owner)).rejects.toThrow(/причину/);
    await finance.setManualPaid(ids.inv, true, "Оплачено наличными, чек утерян", ids.owner);
    expect((await st())!.payment_status).toBe("paid");
    await finance.setManualPaid(ids.inv, false, "", ids.owner);
    expect((await st())!.payment_status).toBe("partial");
  });

  it("overdue is computed from the due date", async () => {
    await db.q("UPDATE documents SET due_date='2026-01-01' WHERE id=$1", [ids.inv]);
    const l = await documents.listDocuments({ status: "overdue" });
    expect(l.rows.map((r) => r.id)).toContain(ids.inv);
  });

  it("payment filter and 'не оплачено' reset keep the payment history", async () => {
    expect((await documents.listDocuments({ payment: "partial" })).rows.map((r) => r.id)).toContain(ids.inv);
    expect((await documents.listDocuments({ payment: "paid" })).rows.map((r) => r.id)).not.toContain(ids.inv);
    await expect(finance.resetPayments(ids.inv, " ", ids.owner)).rejects.toThrow(/причин/i);
    await finance.resetPayments(ids.inv, "клиент вернул деньги", ids.owner);
    const d = await db.q1<{ payment_status: string; paid_amount: string }>("SELECT payment_status, paid_amount::text FROM documents WHERE id=$1", [ids.inv]);
    expect(d).toMatchObject({ payment_status: "unpaid", paid_amount: "0.00" });
    const ps = await db.q<{ cancelled_at: string | null }>("SELECT cancelled_at FROM payments WHERE document_id=$1", [ids.inv]);
    expect(ps.length).toBeGreaterThan(0);
    expect(ps.every((p) => p.cancelled_at)).toBe(true);
    expect((await documents.listDocuments({ payment: "unpaid" })).rows.map((r) => r.id)).toContain(ids.inv);
  });

  it("document editing: rename/comment, saved edits do not touch the document until a new version", async () => {
    const before = await db.q1<{ number: string; total: string; data: { company: unknown } }>("SELECT number, total::text, data FROM documents WHERE id=$1", [ids.inv]);
    await documents.updateMeta(ids.inv, { title: "Счёт за ремонт", note: "позвонить в пятницу" }, ids.owner);
    const d = await db.q1<{ title: string; note: string; number: string; title_custom: boolean }>("SELECT title, note, number, title_custom FROM documents WHERE id=$1", [ids.inv]);
    expect(d).toMatchObject({ title: "Счёт за ремонт", note: "позвонить в пятницу", number: before!.number, title_custom: true });
    const edit = { company_id: ids.co1, doc_type: "invoice", template_id: ids.tInv, client_id: ids.client, client: { name: "ТОО Новое имя", bin: "", address: "г. Алматы" }, date: "2026-12-14", items: [{ name: "Услуга X", unit: "шт", quantity: "3", unit_price: "25000" }] };
    await expect(documents.savePending(ids.inv, { ...edit, company_id: ids.co2 }, ids.owner)).rejects.toThrow(/не меняются/);
    await documents.savePending(ids.inv, edit, ids.owner);
    const mid = await db.q1<{ total: string; pending_changes: unknown }>("SELECT total::text, pending_changes FROM documents WHERE id=$1", [ids.inv]);
    expect(mid!.total).toBe(before!.total);
    expect(mid!.pending_changes).toBeTruthy();
    await documents.discardPending(ids.inv, ids.owner);
    expect((await db.q1<{ p: unknown }>("SELECT pending_changes p FROM documents WHERE id=$1", [ids.inv]))!.p).toBeNull();
    await documents.savePending(ids.inv, edit, ids.owner);
    await documents.reviseDocument(ids.inv, edit, "исправлено имя", ids.owner);
    const after = await db.q1<{ number: string; total: string; title: string; pending_changes: unknown; data: { company: unknown; client: { name: string } } }>("SELECT number, total::text, title, pending_changes, data FROM documents WHERE id=$1", [ids.inv]);
    expect(after).toMatchObject({ number: before!.number, total: "75000.00", title: "Счёт за ремонт", pending_changes: null });
    expect(after!.data.client.name).toBe("ТОО Новое имя");
    expect(after!.data.company).toEqual(before!.data.company);
    const ev = await db.q<{ action: string }>("SELECT action FROM document_events WHERE document_id=$1", [ids.inv]);
    expect(ev.map((e) => e.action)).toEqual(expect.arrayContaining(["meta", "edit.saved", "edit.discarded", "revised", "payment.reset"]));
  });

  it("roles: access matrix", () => {
    const can = perms.canAccess;
    expect(can("employee", "POST", "/api/documents")).toBe(true);
    expect(can("employee", "POST", "/api/payments/x")).toBe(false);
    expect(can("employee", "POST", "/api/documents/x/payments")).toBe(false);
    expect(can("employee", "GET", "/api/registry")).toBe(false);
    expect(can("manager", "GET", "/api/registry")).toBe(true);
    expect(can("employee", "POST", "/api/clients")).toBe(false);
    expect(can("employee", "DELETE", "/api/clients/x")).toBe(false);
    expect(can("manager", "POST", "/api/clients")).toBe(true);
    expect(can("manager", "GET", "/api/settings/users")).toBe(false);
    expect(can("admin", "GET", "/api/settings/users")).toBe(true);
    expect(can("admin", "PUT", "/api/settings/permissions")).toBe(false);
    expect(can("owner", "PUT", "/api/settings/permissions")).toBe(true);
    expect(can("employee", "PATCH", "/api/settings/profile")).toBe(true);
    // owner's override: employees may mark payments
    const custom = { ...perms.DEFAULT_PERMISSIONS, "documents.payments": "employee" as const };
    expect(can("employee", "POST", "/api/documents/x/payments", custom)).toBe(true);
    expect(can("manager", "POST", "/api/documents/x/payments")).toBe(true);
    expect(can("manager", "PUT", "/api/companies/x")).toBe(false);
    expect(can("manager", "GET", "/api/settings/backup")).toBe(false);
    expect(can("admin", "GET", "/api/settings/backup")).toBe(true);
    expect(can("admin", "POST", "/api/settings/restore")).toBe(false);
    expect(can("owner", "POST", "/api/settings/restore")).toBe(true);
    expect(can("employee", "POST", "/api/settings/password")).toBe(true);
    expect(can(undefined, "GET", "/api/documents")).toBe(false);
  });

  it("users: owner by email, last owner protected, admin limits, unique email", async () => {
    const owner = { id: ids.owner, role: "owner" };
    const a = await users.createUserAs(owner, { email: "Admin@X.kz", name: "Админ", password: "12345678", role: "admin" });
    const admin = { id: a.id, role: "admin" };
    await expect(users.createUserAs(admin, { email: "o2@x.kz", name: "O", password: "12345678", role: "owner" })).rejects.toThrow(/только владелец/);
    await expect(users.createUserAs(admin, { email: "admin@x.kz", name: "D", password: "12345678", role: "employee" })).rejects.toThrow(/уже есть/);
    const e = await users.createUserAs(admin, { email: "emp@x.kz", name: "Сотрудник", password: "12345678", role: "employee" });
    await users.updateUserAs(admin, e.id, { name: "Сотрудник 1", role: "manager" });
    await expect(users.updateUserAs(admin, e.id, { email: "ADMIN@x.kz" })).rejects.toThrow(/занят/);
    await expect(users.updateUserAs(admin, ids.owner, { active: false })).rejects.toThrow(/только владелец/);
    await expect(users.updateUserAs(owner, ids.owner, { active: false })).rejects.toThrow(/самого себя/);
    await expect(users.updateUserAs(owner, ids.owner, { role: "admin" })).rejects.toThrow(/свою/);
    // the last owner cannot be demoted even by another owner
    const o2 = await users.createUserAs(owner, { email: "o2@x.kz", name: "O2", password: "12345678", role: "owner" });
    await users.updateUserAs({ id: o2.id, role: "owner" }, ids.owner, { role: "admin" });
    await expect(users.updateUserAs({ id: ids.owner, role: "admin" }, o2.id, { role: "manager" })).rejects.toThrow(/только владелец/);
    await db.q("UPDATE users SET role='owner' WHERE id=$1", [ids.owner]);
    await users.updateUserAs(owner, o2.id, { active: false });
    await expect(users.updateUserAs({ id: o2.id, role: "owner" }, ids.owner, { active: false })).rejects.toThrow(/последний владелец/);
    await db.q("INSERT INTO sessions(user_id, token_hash, csrf_token, expires_at) VALUES ($1,'t1','c',now()+interval '1 day')", [e.id]);
    const r = await users.resetPasswordAs(admin, e.id, {});
    expect(r.password).toMatch(/^[A-Za-z0-9]{12}$/);
    expect((await db.q("SELECT 1 FROM sessions WHERE user_id=$1", [e.id])).length).toBe(0);
    await users.updateUserAs(admin, e.id, { active: false });
    const list = await users.listUsers();
    expect(list.find((x) => x.id === e.id)).toMatchObject({ active: false, role: "manager", name: "Сотрудник 1" });
    const audit = await db.q("SELECT action FROM audit_log WHERE entity='user' AND entity_id=$1 ORDER BY id", [e.id]);
    expect(audit.map((x) => x.action)).toEqual(["user.create", "user.update", "user.password_reset", "user.block"]);
  });

  it("migration 004 makes the main account the owner", async () => {
    const pool = db.pool();
    await pool.query("UPDATE users SET role='employee' WHERE id=$1", [ids.legacyUser]);
    await pool.query("UPDATE users SET email='happy.forever13.04@gmail.com' WHERE id=$1", [ids.legacyUser]);
    const m4 = M.MIGRATIONS.find((m) => m.name.startsWith("004"))!;
    await pool.query(m4.sql);
    expect((await db.q1<{ role: string }>("SELECT role FROM users WHERE id=$1", [ids.legacyUser]))!.role).toBe("owner");
  });

  it("document types: Счёт, АВР, Накладная, Счёт-фактура — check, finalize, file content, PDF, revise", async () => {
    const { createTemplate } = await import("../src/server/templatesService");
    const checks = await import("../src/server/docChecks");
    const { getFile } = await import("../src/server/storage");
    await db.q(
      "UPDATE companies SET director_name='Хапизов Султан Нурланович', signer_name='Хапизов С. Н.', bank_name='АО «Kaspi Bank»', bik='CASPKZKA', kbe='19', legal_address='Талгарский р-н, Амангельды, ул. Талғар 1' WHERE id=$1",
      [ids.co1],
    );
    const fx = (n: string) => fs.readFileSync(`tests/fixtures/templates/${n}.xlsx`);
    const tpl: Record<string, string> = {};
    for (const t of ["invoice", "avr", "waybill", "esf"]) {
      tpl[t] = (await createTemplate({ buf: fx(t), filename: `${t}.xlsx`, meta: { name: `Новый ${t}`, doc_type: t, company_id: ids.co1, is_default: false }, userId: ids.owner }))!.id as string;
      const an = await checks.analyzeTemplate(tpl[t]);
      expect([t, an.unknown, an.foreignItemVars, an.hardcoded]).toEqual([t, [], [], []]);
      expect(an.itemRow).toBeTruthy();
    }
    // the legacy invoice template from production (requisites typed in) is still accepted, the analysis points at them
    const legacyPath = "/mnt/project-files/document-office/templates/Счёт на оплату ИП 13 Sep (с полями).xlsx";
    if (fs.existsSync(legacyPath)) {
      const lt = (await createTemplate({ buf: fs.readFileSync(legacyPath), filename: "old.xlsx", meta: { name: "Старый счёт", doc_type: "invoice", company_id: ids.co1, is_default: false }, userId: ids.owner }))!.id as string;
      const an = await checks.analyzeTemplate(lt);
      expect(an.hardcoded.length).toBeGreaterThan(0);
      tpl.legacy = lt;
    }
    const client = { name: "ТОО «Тест Клиент»", bin: "180540012345", address: "г. Алматы, пр. Абая 1", director_name: "Иванов И. И.", director_position: "Директор", kbe: "17" };
    const base = { company_id: ids.co1, client, date: "2026-12-15" };
    const inputs: Record<string, Record<string, unknown>> = {
      invoice: { ...base, doc_type: "invoice", template_id: tpl.invoice, items: [{ name: "Печать баннера 3×6 м", unit: "шт", quantity: "2", unit_price: "15000" }], fields: { contract: "Договор №5 от 01.12.2026" } },
      avr: { ...base, doc_type: "avr", template_id: tpl.avr, items: [{ name: "Монтаж", unit: "усл", quantity: "1", unit_price: "30000", work_date: "2026-12-14", report_info: "Фотоотчёт" }], fields: { contract: "Договор №5", executor_position: "ИП" } },
      waybill: { ...base, doc_type: "waybill", template_id: tpl.waybill, items: [{ name: "Табличка ПВХ", code: "T-1", unit: "шт", qty_requested: "12", quantity: "10", unit_price: "1500", vat_rate: "none" }], fields: { responsible_person: "Хапизов С. Н.", received_by_name: "Петров П." } },
      esf: { ...base, doc_type: "esf", template_id: tpl.esf, items: [{ name: "Наклейки", unit: "шт", quantity: "100", unit_price: "112", vat_rate: "12" }], fields: { turnover_date: "2026-12-15", vat_mode: "included" } },
    };
    // esf without the turnover date is blocked
    const noTurnover = { ...inputs.esf, fields: { vat_mode: "included" } };
    const c0 = await checks.checkDraft(documents.draftSchema.parse(noTurnover));
    expect(c0.errors.join(" ")).toMatch(/оборота/i);
    const expectIn: Record<string, string[]> = {
      invoice: ["ТОО «Тест Клиент»", "180540012345", "Печать баннера 3×6 м", "040913501254", "Договор №5 от 01.12.2026", "ридцать тысяч"],
      avr: ["Монтаж", "Фотоотчёт", "Иванов И. И.", "Договор №5", "14.12.2026"],
      waybill: ["Табличка ПВХ", "T-1", "12", "Десять", "Петров П."],
      esf: ["Наклейки", "15.12.2026", "1200.00", "11200.00", "12%", "Условия оплаты по договору (контракту): Безналичный расчет Пункт", "Способ отправления: Самовывоз"],
    };
    for (const t of ["invoice", "avr", "waybill", "esf"]) {
      const parsed = documents.draftSchema.parse(inputs[t]);
      const chk = await checks.checkDraft(parsed);
      expect([t, chk.errors]).toEqual([t, []]);
      const d = await documents.saveDraft(null, inputs[t], ids.owner);
      const r = await documents.finalizeDocument(d.id, ids.owner);
      expect(r.number).toBeTruthy();
      const row = await db.q1<{ source_file_id: string; total: string; data: { fields: Record<string, string>; items: Record<string, string>[] } }>("SELECT source_file_id, total::text, data FROM documents WHERE id=$1", [d.id]);
      const f = (await getFile(row!.source_file_id))!;
      const z = await JSZip.loadAsync(f.data);
      let xml = "";
      for (const n of Object.keys(z.files).filter((n) => /sheet\d*\.xml$|sharedStrings\.xml$/.test(n))) xml += await z.file(n)!.async("string");
      const text = xml.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[\s\u00a0]+/g, " ");
      expect(text).not.toMatch(/\{\{/);
      if (process.env.DUMP_TEXT) console.log(t, text.replace(/\s+/g, " ").slice(0, 3000));
      for (const s of expectIn[t]) expect([t, s, text.includes(s)]).toEqual([t, s, true]);
      ids[`t_${t}`] = d.id;
      if (t === "esf") expect(row!.total).toBe("11200.00");
      if (t === "waybill") expect(row!.data.items[0].qty_requested).toBe("12");
      const pdf = await documents.ensurePdf(d.id);
      if (["/usr/bin/soffice", "/usr/bin/libreoffice"].some((x) => fs.existsSync(x))) expect([t, pdf]).toEqual([t, { ok: true }]);
      if (pdf.ok) {
        const pr = await db.q1<{ pdf_file_id: string }>("SELECT pdf_file_id FROM documents WHERE id=$1", [d.id]);
        expect((await getFile(pr!.pdf_file_id))!.data.subarray(0, 4).toString()).toBe("%PDF");
      }
    }
    // revise an esf: new version, type-specific fields kept
    await documents.reviseDocument(ids.t_esf, { ...inputs.esf, items: [{ name: "Наклейки", unit: "шт", quantity: "200", unit_price: "112", vat_rate: "12" }] }, "увеличено количество", ids.owner);
    const rv = await db.q1<{ total: string; data: { fields: Record<string, string> } }>("SELECT total::text, data FROM documents WHERE id=$1", [ids.t_esf]);
    expect(rv!.total).toBe("22400.00");
    expect(rv!.data.fields.turnover_date).toBe("2026-12-15");
    expect((await db.q("SELECT 1 FROM document_versions WHERE document_id=$1", [ids.t_esf])).length).toBe(2);
    // legacy template still renders with the new engine
    if (tpl.legacy) {
      const d = await documents.saveDraft(null, { ...inputs.invoice, template_id: tpl.legacy }, ids.owner);
      await documents.finalizeDocument(d.id, ids.owner);
      expect((await db.q1<{ total: string }>("SELECT total::text FROM documents WHERE id=$1", [d.id]))!.total).toBe("30000.00");
    }
    // old documents (data without the new fields) still re-render: the legacy invoice from the first test
    await documents.reviseDocument(ids.inv, { company_id: ids.co1, doc_type: "invoice", template_id: ids.tInv, client_id: ids.client, client: { name: "ТОО Новое имя", bin: "", address: "г. Алматы" }, date: "2026-12-14", items: [{ name: "Услуга X", unit: "шт", quantity: "3", unit_price: "25000" }] }, "повтор после обновления", ids.owner);
  }, 120_000);

  it("integrity check passes", async () => {
    const r = await backup.integrityCheck(db.pool());
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("backup → restore into an empty database reproduces everything; second restore adds nothing", async () => {
    const b = await backup.exportBackup(db.pool(), { files: true });
    const json = JSON.parse(JSON.stringify(b)); // as it would be read from the file
    p2 = new Pool({ connectionString: urlFor(DB2) });
    await p2.query("CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const m of M.MIGRATIONS) {
      await p2.query(m.sql);
      await p2.query("INSERT INTO schema_migrations(name) VALUES ($1)", [m.name]);
    }
    // the fresh target has its own seed rows (businesses, modules) — restore must cope with them
    const c = await p2.connect();
    const dry = await backup.restoreBackup(c, json, { dryRun: true });
    expect((await p2.query("SELECT count(*)::int n FROM documents")).rows[0].n).toBe(0);
    expect(dry.documents.inserted).toBe(b.counts.documents);
    const rep = await backup.restoreBackup(c, json, { dryRun: false });
    for (const [t, n] of Object.entries(b.counts)) {
      const cnt = (await p2.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n;
      expect([t, cnt]).toEqual([t, n]);
    }
    expect(rep.payments.inserted).toBe(b.counts.payments);
    const again = await backup.restoreBackup(c, json, { dryRun: false });
    expect(Object.values(again).every((x) => x.inserted === 0)).toBe(true);
    c.release();
    // files restored byte-for-byte; integrity check on the restored copy
    const h = await p2.query("SELECT count(*)::int n FROM files WHERE encode(sha256(data),'hex')<>sha256");
    expect(h.rows[0].n).toBe(0);
    const ic = await backup.integrityCheck(p2);
    expect(ic.checks.filter((x) => !x.ok)).toEqual([]);
    const doc = (await p2.query("SELECT basis_document_id FROM documents WHERE id=$1", [ids.avr])).rows[0];
    expect(doc.basis_document_id).toBe(ids.inv);
  }, 60_000);
});
