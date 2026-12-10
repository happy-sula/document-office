import path from "node:path";

function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Не задана переменная окружения ${name}`);
  return v;
}

export const env = {
  get databaseUrl() {
    // NETLIFY_DATABASE_URL is set by Netlify's Neon extension
    return req("DATABASE_URL", process.env.NETLIFY_DATABASE_URL);
  },
  get appUrl() {
    // Netlify sets URL (main site address); Vercel sets VERCEL_PROJECT_PRODUCTION_URL (host only)
    const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "";
    return (process.env.APP_URL || process.env.URL || vercel || "http://localhost:3000").replace(/\/$/, "");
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
    return this.appUrl.startsWith("https://");
  },
  get timezone() {
    return "Asia/Almaty";
  },
};

export function googleConfigured() {
  return Boolean(env.googleClientId && env.googleClientSecret);
}
