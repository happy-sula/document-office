-- Serverless hosting has no persistent disk: file bytes are stored in the database.
ALTER TABLE files ADD COLUMN IF NOT EXISTS data bytea;
ALTER TABLE files ALTER COLUMN storage_key DROP NOT NULL;
