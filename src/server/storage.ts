import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { env } from "./env";
import { q, q1, type Queryable } from "./db";

export type StoredFile = { id: string; storage_key: string; original_name: string; mime: string; size: string; sha256: string };

function fullPath(key: string) {
  if (!/^[a-z0-9/._-]+$/i.test(key) || key.includes("..")) throw new Error("Некорректный ключ файла");
  return path.join(env.dataDir, "files", key);
}

export async function saveFile(buf: Buffer, originalName: string, mime: string, client?: Queryable): Promise<StoredFile> {
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  const id = crypto.randomUUID();
  const row = await q1<StoredFile>(
    "INSERT INTO files(id, storage_key, original_name, mime, size, sha256, data) VALUES ($1,NULL,$2,$3,$4,$5,$6) RETURNING id, storage_key, original_name, mime, size, sha256",
    [id, originalName.slice(0, 250), mime, buf.length, sha, buf],
    client,
  );
  return row!;
}

export async function getFile(id: string): Promise<{ meta: StoredFile; data: Buffer } | null> {
  const row = await q1<StoredFile & { data: Buffer | null }>("SELECT * FROM files WHERE id=$1", [id]);
  if (!row) return null;
  const { data: bytes, ...meta } = row;
  // Older installs kept bytes on disk (DATA_DIR); new files live in the database.
  const data = bytes ?? (meta.storage_key ? await fs.readFile(fullPath(meta.storage_key)) : null);
  if (!data) return null;
  return { meta, data };
}

export async function getFileMeta(id: string) {
  return q1<StoredFile>("SELECT id, storage_key, original_name, mime, size, sha256 FROM files WHERE id=$1", [id]);
}

export async function fileExists(id: string) {
  const r = await q("SELECT 1 FROM files WHERE id=$1", [id]);
  return r.length > 0;
}
