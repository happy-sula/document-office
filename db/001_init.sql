-- Document Office: initial schema
-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is needed there (some managed databases do not let
-- an ordinary user create extensions). Only on PostgreSQL 12 and older the function comes from pgcrypto.
-- Changing this file does not re-run it on databases that already applied 001 (migrations are tracked by name).
DO $$
BEGIN
  IF current_setting('server_version_num')::int < 130000 THEN
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','user')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ip text,
  user_agent text
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  ip text,
  ok boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_key text NOT NULL UNIQUE,
  original_name text NOT NULL,
  mime text NOT NULL,
  size bigint NOT NULL,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  short_name text NOT NULL,
  nickname text NOT NULL DEFAULT '',
  legal_form text NOT NULL DEFAULT 'ИП' CHECK (legal_form IN ('ИП','ТОО','АО','ФЛ','Другое')),
  bin text NOT NULL DEFAULT '',
  legal_address text NOT NULL DEFAULT '',
  actual_address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  bank_name text NOT NULL DEFAULT '',
  bik text NOT NULL DEFAULT '',
  iik text NOT NULL DEFAULT '',
  kbe text NOT NULL DEFAULT '',
  knp text NOT NULL DEFAULT '',
  director_name text NOT NULL DEFAULT '',
  director_position text NOT NULL DEFAULT '',
  signer_name text NOT NULL DEFAULT '',
  signer_basis text NOT NULL DEFAULT '',
  vat_payer boolean NOT NULL DEFAULT false,
  vat_rate numeric(5,2) NOT NULL DEFAULT 0,
  logo_file_id uuid REFERENCES files(id),
  brand_color text NOT NULL DEFAULT '#2563eb',
  -- Google Drive mapping
  drive_folder_id text,
  drive_folder_name text,
  drive_layout text NOT NULL DEFAULT 'deal_folder' CHECK (drive_layout IN ('deal_folder','type_folders','flat')),
  deal_folder_pattern text NOT NULL DEFAULT '№{number} — {client}',
  file_name_pattern text NOT NULL DEFAULT '{type} №{number} от {date} - {client}',
  allow_create_folders boolean NOT NULL DEFAULT false,
  type_folders jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  legal_form text NOT NULL DEFAULT '',
  bin text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  bank_name text NOT NULL DEFAULT '',
  bik text NOT NULL DEFAULT '',
  iik text NOT NULL DEFAULT '',
  director_name text NOT NULL DEFAULT '',
  director_position text NOT NULL DEFAULT '',
  contract text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clients_name_idx ON clients (lower(name));
CREATE INDEX IF NOT EXISTS clients_bin_idx ON clients (bin);

-- Numbering sequences: one per company + document type (+ year when yearly reset)
CREATE TABLE IF NOT EXISTS number_sequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  doc_type text NOT NULL,
  prefix text NOT NULL DEFAULT '',
  suffix text NOT NULL DEFAULT '',
  pad_length int NOT NULL DEFAULT 0,
  start_number int NOT NULL DEFAULT 1,
  next_number int NOT NULL DEFAULT 1,
  yearly_reset boolean NOT NULL DEFAULT false,
  current_year int NOT NULL DEFAULT 0,
  shared_with text, -- doc_type whose sequence this one shares (e.g. avr -> invoice)
  UNIQUE (company_id, doc_type)
);

CREATE TABLE IF NOT EXISTS templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  doc_type text NOT NULL,
  company_id uuid REFERENCES companies(id) ON DELETE SET NULL,
  format text NOT NULL CHECK (format IN ('xlsx','docx','pdf')),
  is_default boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  current_version int NOT NULL DEFAULT 1,
  source_drive_file_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  version int NOT NULL,
  file_id uuid NOT NULL REFERENCES files(id),
  original_file_id uuid REFERENCES files(id),
  mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  detected jsonb NOT NULL DEFAULT '{}'::jsonb,
  comment text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version)
);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  client_id uuid REFERENCES clients(id),
  doc_type text NOT NULL,
  number_int int,
  number text NOT NULL DEFAULT '',
  doc_year int NOT NULL,
  doc_date date NOT NULL,
  title text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','created','sent','paid','cancelled','archived')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid','na')),
  avr_status text NOT NULL DEFAULT 'none' CHECK (avr_status IN ('none','created','signed','na')),
  source text NOT NULL DEFAULT 'site' CHECK (source IN ('site','drive_import')),
  template_id uuid REFERENCES templates(id),
  template_version int,
  basis_document_id uuid REFERENCES documents(id),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,   -- full snapshot of all fields (company/client snapshot, items, extra)
  total numeric(18,2) NOT NULL DEFAULT 0,
  vat_total numeric(18,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'KZT',
  client_name text NOT NULL DEFAULT '',
  client_bin text NOT NULL DEFAULT '',
  source_file_id uuid REFERENCES files(id),
  pdf_file_id uuid REFERENCES files(id),
  -- Google Drive
  drive_file_id text,
  drive_pdf_file_id text,
  drive_folder_id text,
  drive_web_link text,
  drive_pdf_web_link text,
  drive_md5 text,
  drive_modified_time timestamptz,
  sync_status text NOT NULL DEFAULT 'not_synced' CHECK (sync_status IN ('not_synced','pending','synced','error','conflict','imported')),
  sync_error text,
  last_synced_at timestamptz,
  registry_row int,
  registry_synced_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_company_type_idx ON documents(company_id, doc_type, doc_date DESC);
CREATE INDEX IF NOT EXISTS documents_date_idx ON documents(doc_date DESC);
CREATE INDEX IF NOT EXISTS documents_client_name_idx ON documents(lower(client_name));
CREATE UNIQUE INDEX IF NOT EXISTS documents_drive_file_uq ON documents(drive_file_id) WHERE drive_file_id IS NOT NULL;
-- number uniqueness among site-created, non-draft documents (drafts reserve no number)
CREATE UNIQUE INDEX IF NOT EXISTS documents_number_uq ON documents(company_id, doc_type, doc_year, number)
  WHERE source = 'site' AND number <> '';

CREATE TABLE IF NOT EXISTS document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version int NOT NULL,
  source_file_id uuid REFERENCES files(id),
  pdf_file_id uuid REFERENCES files(id),
  data jsonb NOT NULL,
  drive_file_id text,
  drive_pdf_file_id text,
  reason text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version)
);

CREATE TABLE IF NOT EXISTS document_events (
  id bigserial PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_events_doc_idx ON document_events(document_id, at DESC);

-- Drive index: every file seen in the mapped Drive folders (for catalog + dedupe)
CREATE TABLE IF NOT EXISTS drive_files (
  drive_id text PRIMARY KEY,
  name text NOT NULL,
  mime text NOT NULL,
  parent_id text,
  company_id uuid REFERENCES companies(id) ON DELETE SET NULL,
  is_folder boolean NOT NULL DEFAULT false,
  md5 text,
  size bigint,
  modified_time timestamptz,
  web_link text,
  path text NOT NULL DEFAULT '',
  parsed jsonb NOT NULL DEFAULT '{}'::jsonb,
  document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  trashed boolean NOT NULL DEFAULT false,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS drive_files_parent_idx ON drive_files(parent_id);
CREATE INDEX IF NOT EXISTS drive_files_company_idx ON drive_files(company_id);

CREATE TABLE IF NOT EXISTS google_connections (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  google_email text,
  scopes text NOT NULL DEFAULT '',
  refresh_token_enc text,
  access_token_enc text,
  access_expires_at timestamptz,
  status text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected','connected','error','revoked')),
  last_error text,
  root_folder_id text,
  root_folder_name text,
  registry_spreadsheet_id text,
  registry_sheet_name text,
  registry_columns jsonb NOT NULL DEFAULT '{}'::jsonb,
  changes_page_token text,
  last_sync_at timestamptz,
  last_sync_result jsonb,
  connected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state text PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  code_verifier text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity text NOT NULL DEFAULT '',
  entity_id text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log(at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);
