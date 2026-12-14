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
let orders: typeof import("../src/server/orders");
let clients: typeof import("../src/server/clients");
let backup: typeof import("../src/server/backup");
let esf: typeof import("../src/server/esf");
let reports: typeof import("../src/server/reports");
let db: typeof import("../src/server/db");
let perms: typeof import("../src/server/permissions");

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

run("Business Office — integration", () => {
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
    orders = await import("../src/server/orders");
    clients = await import("../src/server/clients");
    backup = await import("../src/server/backup");
    esf = await import("../src/server/esf");
    reports = await import("../src/server/reports");
    perms = await import("../src/server/permissions");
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
    const b = await db.q("SELECT code FROM businesses ORDER BY code");
    expect(b.map((x) => x.code)).toEqual(["PF", "PS"]);
  });

  it("counterparties: roles, search by BIN, duplicate BIN blocked", async () => {
    const c = (await clients.createClient({ name: "ТОО «Очень длинное наименование заказчика для проверки переноса строк в документах и таблицах»", bin: "123456789012", address: "г. Алматы", roles: ["client", "supplier"], contact_person: "Айгерим" }, ids.owner))!;
    ids.client = c.id;
    const s = (await clients.createClient({ name: "ИП Подрядчик", bin: "111111111111", roles: ["contractor"] }, ids.owner))!;
    ids.contractor = s.id;
    await expect(clients.createClient({ name: "Дубль", bin: "123456789012" }, ids.owner)).rejects.toThrow(/уже есть/);
    expect((await clients.listClients("1234567890")).length).toBe(1);
    expect((await clients.listClients("", 100, "contractor")).map((x) => x.id)).toEqual([ids.contractor]);
    expect((await clients.listClients("", 100, "supplier")).map((x) => x.id)).toEqual([ids.client]);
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
    const card = await clients.getCounterpartyCard(ids.client);
    expect(card.paid_total).toBe("20000.00");
    // the 6 invoices = 300 000; paid 20 000 → debt 280 000
    expect(card.debt_total).toBe("280000.00");
  });

  it("overdue is computed from the due date", async () => {
    await db.q("UPDATE documents SET due_date='2026-01-01' WHERE id=$1", [ids.inv]);
    const l = await documents.listDocuments({ status: "overdue" });
    expect(l.rows.map((r) => r.id)).toContain(ids.inv);
  });

  it("orders: numbering, expenses, adjustments, profit, links to documents", async () => {
    const ps = (await db.q1<{ id: string }>("SELECT id FROM businesses WHERE code='PS'"))!.id;
    const o = await orders.createOrder({ title: "Печать каталогов", business_id: ps, company_id: ids.co1, client_id: ids.client, sale_amount: "50000", order_date: "2026-12-14" }, ids.owner);
    expect(o.number).toBe("PS-0001");
    ids.order = o.id;
    await orders.addExpense(o.id, { kind: "actual", category: "materials", amount: "12000", payment_status: "paid", payment_method: "kaspi" }, ids.owner);
    await orders.addExpense(o.id, { kind: "actual", category: "contractor", amount: "8000", counterparty_id: ids.contractor }, ids.owner);
    await orders.addExpense(o.id, { kind: "planned", category: "delivery", amount: "25000" }, ids.owner);
    await expect(orders.addExpense(o.id, { kind: "planned", category: "delivery", amount: "1", payment_status: "paid" }, ids.owner)).rejects.toThrow(/Запланированный/);
    await orders.addAdjustment(o.id, { kind: "discount", amount: "5000" }, ids.owner);
    await orders.addAdjustment(o.id, { kind: "extra", amount: "2000", note: "срочность" }, ids.owner);
    await orders.linkDocument(o.id, ids.inv, ids.owner);
    // the 20 000 payment already registered on the invoice now counts for the order
    let g = await orders.getOrder(o.id);
    expect(g.finance).toMatchObject({
      revenue: "47000.00",
      cost: "20000.00",
      gross_profit: "27000.00",
      planned_cost: "25000.00",
      planned_profit: "22000.00",
      received: "20000.00",
      client_balance: "27000.00",
      unpaid_expenses: "8000.00",
      cash_result: "8000.00",
      margin: "57.4",
    });
    // a cash payment without invoice
    await finance.registerPayment({ order_id: o.id, amount: "27000", method: "cash" }, ids.owner);
    g = await orders.getOrder(o.id);
    expect(g.finance.client_balance).toBe("0.00");
    // the invoice cannot be linked to a second order, and a document of another company is rejected
    const o2 = await orders.createOrder({ title: "Другой", business_id: ps, company_id: ids.co1, sale_amount: "1" }, ids.owner);
    await expect(orders.linkDocument(o2.id, ids.inv, ids.owner)).rejects.toThrow(/уже привязан/);
    const pf = (await db.q1<{ id: string }>("SELECT id FROM businesses WHERE code='PF'"))!.id;
    const o3 = await orders.createOrder({ title: "Printify", business_id: pf, company_id: ids.co2, sale_amount: "100" }, ids.owner);
    expect(o3.number).toBe("PF-0001");
    await expect(orders.linkDocument(o3.id, ids.avr, ids.owner)).rejects.toThrow(/другой компанией/);
    // status history
    await orders.setOrderStatus(o.id, "production", "", ids.owner);
    await expect(orders.setOrderStatus(o.id, "cancelled", "", ids.owner)).rejects.toThrow(/причину/);
    g = await orders.getOrder(o.id);
    expect(g.events.some((e) => e.action === "status" && e.details.to === "production")).toBe(true);
    // unlink moves the invoice's payments out of the order
    await orders.unlinkDocument(o.id, ids.inv, ids.owner);
    expect((await orders.getOrder(o.id)).finance.received).toBe("27000.00");
    await orders.linkDocument(o.id, ids.inv, ids.owner);
  });

  it("reports keep companies and business directions apart", async () => {
    const r = await reports.financeReport({ date_from: "2026-12-01", date_to: "2026-12-31" });
    const ps = r.businesses.find((b) => b.name === "Pechat Study")!;
    const pf = r.businesses.find((b) => b.name === "Printify")!;
    expect(ps.revenue).toBe("47001.00");
    expect(ps.profit).toBe("27001.00");
    expect(pf.revenue).toBe("100.00");
    const c1 = r.byCompany.find((c) => c.id === ids.co1)!;
    const c2 = r.byCompany.find((c) => c.id === ids.co2)!;
    expect(c1.invoiced).toBe("300000.00");
    expect(c2.invoiced).toBe("0");
    expect(c1.received).toBe("48000.00"); // 20000 + 30000(cancelled→excluded) … = 20000+1000-1000+27000
    expect(r.payables.length).toBe(1);
    const only = await reports.financeReport({ business_id: pf ? r.businesses.find((b) => b.name === "Printify")!.id : "" });
    expect(only.businesses.map((b) => b.name)).toEqual(["Printify"]);
  });

  it("ESF: validation, no fake sending, duplicate protection", async () => {
    const prep = await esf.prepareEsf(ids.inv);
    expect(prep.official).toBe(false);
    expect(esf.esfGatewayStatus().configured).toBe(false);
    const rec = await esf.createEsfRecord(ids.inv, ids.owner);
    await expect(esf.createEsfRecord(ids.inv, ids.owner)).rejects.toThrow(/повторное/);
    await expect(esf.updateEsfRecord(ids.inv, rec.id, { status: "submitted" }, ids.owner)).rejects.toThrow(/регистрационный номер/);
    await esf.updateEsfRecord(ids.inv, rec.id, { status: "submitted", registration_number: "ESF-990000000000-20261214-0001" }, ids.owner);
    await esf.updateEsfRecord(ids.inv, rec.id, { status: "delivered" }, ids.owner);
    const h = await esf.esfHistory(ids.inv);
    expect(h.records[0].registration_number).toBe("ESF-990000000000-20261214-0001");
    expect(h.events.length).toBe(3);
  });

  it("roles: access matrix", () => {
    const can = perms.canAccess;
    expect(can("employee", "POST", "/api/documents")).toBe(true);
    expect(can("employee", "POST", "/api/payments")).toBe(false);
    expect(can("employee", "POST", "/api/documents/x/payments")).toBe(false);
    expect(can("employee", "GET", "/api/reports")).toBe(false);
    expect(can("employee", "DELETE", "/api/clients/x")).toBe(false);
    expect(can("manager", "POST", "/api/documents/x/payments")).toBe(true);
    expect(can("manager", "PUT", "/api/companies/x")).toBe(false);
    expect(can("manager", "GET", "/api/settings/backup")).toBe(false);
    expect(can("admin", "GET", "/api/settings/backup")).toBe(true);
    expect(can("admin", "POST", "/api/settings/restore")).toBe(false);
    expect(can("owner", "POST", "/api/settings/restore")).toBe(true);
    expect(can("employee", "POST", "/api/settings/password")).toBe(true);
    expect(can(undefined, "GET", "/api/documents")).toBe(false);
  });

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
    await p2.query("DELETE FROM businesses; DELETE FROM modules;"); // the empty target has only seed rows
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
