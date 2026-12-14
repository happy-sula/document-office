-- Business Office: counterparties, payments, orders, expenses, roles, ESF tracking.
-- Additive only: no existing rows are deleted, no document numbers are changed.

-- ---------- Roles ----------
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
-- legacy role "user" (could edit everything except users/backup) = manager
UPDATE users SET role='manager' WHERE role='user';
-- the first administrator becomes the owner (only if there is no owner yet)
UPDATE users SET role='owner'
 WHERE id = (SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM users WHERE role='owner');
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner','admin','manager','employee'));
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'employee';

-- ---------- Counterparties (the existing clients table is kept and extended) ----------
ALTER TABLE clients ADD COLUMN IF NOT EXISTS contact_person text NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS roles text[] NOT NULL DEFAULT '{client}';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS clients_roles_idx ON clients USING gin (roles);

-- ---------- Business directions ----------
CREATE TABLE IF NOT EXISTS businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{1,6}$'),
  company_id uuid REFERENCES companies(id) ON DELETE SET NULL, -- default legal entity for this direction
  next_order_number int NOT NULL DEFAULT 1,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO businesses(name, code) VALUES ('Pechat Study','PS'), ('Printify','PF') ON CONFLICT DO NOTHING;

-- ---------- Orders ----------
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  title text NOT NULL,
  business_id uuid NOT NULL REFERENCES businesses(id),
  company_id uuid REFERENCES companies(id),
  client_id uuid REFERENCES clients(id),
  client_name text NOT NULL DEFAULT '',
  order_date date NOT NULL,
  due_date date,
  description text NOT NULL DEFAULT '',
  sale_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (sale_amount >= 0),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','pricing','awaiting_payment','paid','production','review','ready','delivered','closed','cancelled')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_business_idx ON orders(business_id, order_date DESC);
CREATE INDEX IF NOT EXISTS orders_client_idx ON orders(client_id);

CREATE TABLE IF NOT EXISTS order_events (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  user_id uuid REFERENCES users(id),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_idx ON order_events(order_id, at DESC);

-- discounts and additional income of an order (signed by kind, amounts are positive)
CREATE TABLE IF NOT EXISTS order_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  kind text NOT NULL CHECK (kind IN ('discount','extra')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  adj_date date NOT NULL,
  note text NOT NULL DEFAULT '',
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  kind text NOT NULL DEFAULT 'actual' CHECK (kind IN ('planned','actual')),
  category text NOT NULL CHECK (category IN ('contractor','materials','delivery','courier','packaging','commission','additional','other')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  expense_date date NOT NULL,
  counterparty_id uuid REFERENCES clients(id),
  payee text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  payment_method text NOT NULL DEFAULT '' CHECK (payment_method IN ('','cash','card','transfer','kaspi','other')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','paid')),
  paid_at date,
  file_id uuid REFERENCES files(id),
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_expenses_order_idx ON order_expenses(order_id);
CREATE INDEX IF NOT EXISTS order_expenses_date_idx ON order_expenses(expense_date);

-- ---------- Documents: link to orders, due date, payment tracking ----------
ALTER TABLE documents ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES orders(id);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS paid_amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS manual_paid_reason text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS manual_paid_at timestamptz;
CREATE INDEX IF NOT EXISTS documents_order_idx ON documents(order_id);

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check
  CHECK (status IN ('draft','created','sent','awaiting_payment','paid','cancelled','archived'));
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_payment_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_payment_status_check
  CHECK (payment_status IN ('unpaid','partial','paid','overpaid','na'));

-- Invoices that were marked "paid" before payments existed keep that status as a manual confirmation.
UPDATE documents SET manual_paid_reason = 'Отмечено оплаченным до введения учёта платежей', manual_paid_at = updated_at
 WHERE payment_status = 'paid' AND manual_paid_reason IS NULL;

-- ---------- Payments (incoming money and refunds, registered separately from documents) ----------
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  document_id uuid REFERENCES documents(id),
  order_id uuid REFERENCES orders(id),
  counterparty_id uuid REFERENCES clients(id),
  kind text NOT NULL DEFAULT 'incoming' CHECK (kind IN ('incoming','refund')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  paid_at date NOT NULL,
  method text NOT NULL DEFAULT '' CHECK (method IN ('','cash','card','transfer','kaspi','other')),
  reference text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (document_id IS NOT NULL OR order_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS payments_doc_idx ON payments(document_id);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments(order_id);
CREATE INDEX IF NOT EXISTS payments_date_idx ON payments(paid_at);
-- protection against double submit of the same payment (same doc/order, amount, date, reference)
CREATE UNIQUE INDEX IF NOT EXISTS payments_dedupe_uq ON payments(coalesce(document_id::text, order_id::text), kind, amount, paid_at, reference)
  WHERE cancelled_at IS NULL AND reference <> '';

-- ---------- ESF tracking (official ESF is issued in IS ESF; this stores the trail) ----------
CREATE TABLE IF NOT EXISTS esf_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id),
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','submitted','delivered','declined','revoked','error')),
  registration_number text,
  esf_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_hash text NOT NULL DEFAULT '',
  error text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- one active ESF per document (protection against duplicates)
CREATE UNIQUE INDEX IF NOT EXISTS esf_records_doc_uq ON esf_records(document_id) WHERE status NOT IN ('revoked','error','declined');
CREATE UNIQUE INDEX IF NOT EXISTS esf_records_regnum_uq ON esf_records(registration_number) WHERE registration_number IS NOT NULL;
CREATE TABLE IF NOT EXISTS esf_events (
  id bigserial PRIMARY KEY,
  esf_id uuid NOT NULL REFERENCES esf_records(id),
  user_id uuid REFERENCES users(id),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Module registry (future Business Office modules plug in here) ----------
CREATE TABLE IF NOT EXISTS modules (
  id text PRIMARY KEY,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  installed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO modules(id, name) VALUES ('documents','Документооборот'), ('counterparties','Контрагенты'), ('orders','Заказы'), ('finance','Финансы и отчёты')
ON CONFLICT DO NOTHING;
