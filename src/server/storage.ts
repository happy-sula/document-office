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
  const ext = (path.extname(originalName).toLowerCase().match(/^\.[a-z0-9]{1,6}$/) || [""])[0];
  const key = `${id.slice(0, 2)}/${id}${ext}`;
  const p = fullPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, buf, { mode: 0o600 });
  const row = await q1<StoredFile>(
    "INSERT INTO files(id, storage_key, original_name, mime, size, sha256) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    [id, key, originalName.slice(0, 250), mime, buf.length, sha],
    client,
  );
  return row!;
}

export async function getFile(id: string): Promise<{ meta: StoredFile; data: Buffer } | null> {
  const meta = await q1<StoredFile>("SELECT * FROM files WHERE id=$1", [id]);
  if (!meta) return null;
  const data = await fs.readFile(fullPath(meta.storage_key));
  return { meta, data };
}

export async function getFileMeta(id: string) {
  return q1<StoredFile>("SELECT * FROM files WHERE id=$1", [id]);
}

export async function fileExists(id: string) {
  const r = await q("SELECT 1 FROM files WHERE id=$1", [id]);
  return r.length > 0;
}
