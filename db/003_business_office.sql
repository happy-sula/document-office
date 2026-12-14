-- Roles, user blocking, payment tracking for documents.
-- Additive only: no existing rows are deleted, no document numbers are changed.
-- (The file name is kept for compatibility: a database that already applied an earlier, larger
--  version of this migration keeps its extra tables untouched; the application does not use them.)

-- ---------- Roles ----------
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
-- legacy role "user" = manager
UPDATE users SET role='manager' WHERE role='user';
-- the first administrator becomes the owner (only if there is no owner yet)
UPDATE users SET role='owner'
 WHERE id = (SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM users WHERE role='owner');
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner','admin','manager','employee'));
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'employee';

-- ---------- Documents: payment tracking ----------
ALTER TABLE documents ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS paid_amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS manual_paid_reason text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS manual_paid_at timestamptz;

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check
  CHECK (status IN ('draft','created','sent','awaiting_payment','paid','cancelled','archived'));
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_payment_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_payment_status_check
  CHECK (payment_status IN ('unpaid','partial','paid','overpaid','na'));

-- Invoices that were marked "paid" before payments existed keep that status as a manual confirmation.
UPDATE documents SET manual_paid_reason = 'Отмечено оплаченным до введения учёта платежей', manual_paid_at = updated_at
 WHERE payment_status = 'paid' AND manual_paid_reason IS NULL;

-- ---------- Payments (registered separately; a document's payment status is derived from them) ----------
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  document_id uuid REFERENCES documents(id),
  kind text NOT NULL DEFAULT 'incoming' CHECK (kind IN ('incoming','refund')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  paid_at date NOT NULL,
  method text NOT NULL DEFAULT '' CHECK (method IN ('','cash','card','transfer','kaspi','other')),
  reference text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_doc_idx ON payments(document_id);
CREATE INDEX IF NOT EXISTS payments_date_idx ON payments(paid_at);
