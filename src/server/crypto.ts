import crypto from "node:crypto";
import { env } from "./env";

function key(): Buffer {
  const explicit = (process.env.APP_ENCRYPTION_KEY || "").trim();
  if (!explicit) {
    // No dedicated key set (simple free-hosting setup): derive one from the Google client secret, which lives only in
    // the hosting's environment variables, never in the database. Changing the secret requires reconnecting Google.
    const secret = env.googleClientSecret;
    if (!secret) throw new Error("Не задан APP_ENCRYPTION_KEY (или GOOGLE_CLIENT_SECRET) для шифрования токенов");
    return Buffer.from(crypto.hkdfSync("sha256", secret, "document-office", "oauth-token-encryption", 32));
  }
  const raw = explicit;
  let k: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) k = Buffer.from(raw, "hex");
  else k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("APP_ENCRYPTION_KEY должен быть 32 байта (64 hex-символа или base64)");
  return k;
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url) */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const tag = c.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

export function decrypt(payload: string): string {
  const [v, iv, tag, data] = payload.split(".");
  if (v !== "v1") throw new Error("Неизвестный формат шифротекста");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}
