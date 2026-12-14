-- User management: last activity, main owner account, guaranteed owner.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- The main account of the business is the owner (and therefore also an administrator).
UPDATE users SET role='owner', active=true WHERE lower(email)='happy.forever13.04@gmail.com';

-- There must always be at least one active owner: the earliest active user, if nobody is.
UPDATE users SET role='owner'
 WHERE id = (SELECT id FROM users WHERE active ORDER BY created_at LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM users WHERE role='owner' AND active);

-- Companies: several bank accounts (the first/default one is still mirrored into bank_name/bik/iik).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bank_accounts jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Clients: actual address and КБе (filled by "Импортировать реквизиты"; empty for existing clients).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS actual_address text NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS kbe text NOT NULL DEFAULT '';

-- Documents: comment, renamed title, saved-but-not-yet-generated edits of a final document.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS title_custom boolean NOT NULL DEFAULT false;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS pending_changes jsonb;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS pending_at timestamptz;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS pending_by uuid REFERENCES users(id);
