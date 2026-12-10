import path from "node:path";

function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Не задана переменная окружения ${name}`);
  return v;
}

export const env = {
  get databaseUrl() {
    return req("DATABASE_URL");
  },
  get appUrl() {
    return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  },
  get dataDir() {
    return path.resolve(process.env.DATA_DIR || "./data");
  },
  /** 32-byte key, base64 or hex. Used for AES-256-GCM encryption of OAuth tokens. */
  get encryptionKey() {
    return req("APP_ENCRYPTION_KEY");
  },
  get googleClientId() {
    return process.env.GOOGLE_CLIENT_ID || "";
  },
  get googleClientSecret() {
    return process.env.GOOGLE_CLIENT_SECRET || "";
  },
  get googleRedirectUri() {
    return process.env.GOOGLE_REDIRECT_URI || `${this.appUrl}/api/google/callback`;
  },
  get sofficePath() {
    return process.env.SOFFICE_PATH || "soffice";
  },
  get secureCookies() {
    return (process.env.APP_URL || "").startsWith("https://");
  },
  get timezone() {
    return "Asia/Almaty";
  },
};

export function googleConfigured() {
  return Boolean(env.googleClientId && env.googleClientSecret);
}
