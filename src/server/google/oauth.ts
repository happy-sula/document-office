import { OAuth2Client as OAuth2 } from "google-auth-library";
import { oauth2 as oauth2Api } from "@googleapis/oauth2";
import { drive as driveApi } from "@googleapis/drive";
import type { OAuth2Client, Credentials } from "google-auth-library";
import crypto from "node:crypto";
import { q, q1 } from "../db";
import { encrypt, decrypt, randomToken } from "../crypto";
import { env, googleConfigured } from "../env";
import { HttpError } from "../http";
import { audit } from "../audit";

/**
 * Scopes:
 *  - drive: required to find and read folders/files the user created earlier
 *    (drive.file only sees files created by this app) and to save new documents
 *    into those existing folders. The Sheets API accepts the same scope for the
 *    registry spreadsheet, so no separate spreadsheets scope is requested.
 *  - openid/email: to show which Google account is connected.
 */
export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/drive"];

export type Connection = {
  google_email: string | null;
  scopes: string;
  refresh_token_enc: string | null;
  access_token_enc: string | null;
  access_expires_at: string | null;
  status: "disconnected" | "connected" | "error" | "revoked";
  last_error: string | null;
  root_folder_id: string | null;
  root_folder_name: string | null;
  registry_spreadsheet_id: string | null;
  registry_sheet_name: string | null;
  registry_columns: Record<string, number>;
  last_sync_at: string | null;
  last_sync_result: unknown;
  connected_at: string | null;
};

export function oauthClient(): OAuth2Client {
  if (!googleConfigured()) throw new HttpError(400, "Google OAuth не настроен: задайте GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET на сервере");
  return new OAuth2(env.googleClientId, env.googleClientSecret, env.googleRedirectUri);
}

export async function getConnection(): Promise<Connection> {
  await q("INSERT INTO google_connections(id) VALUES (1) ON CONFLICT DO NOTHING");
  return (await q1<Connection>("SELECT * FROM google_connections WHERE id=1"))!;
}

export async function startAuth(userId: string): Promise<string> {
  const client = oauthClient();
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  await q("DELETE FROM oauth_states WHERE created_at < now() - interval '1 hour'");
  await q("INSERT INTO oauth_states(state, user_id, code_verifier) VALUES ($1,$2,$3)", [state, userId, verifier]);
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: GOOGLE_SCOPES,
    state,
    code_challenge: challenge,
    // googleapis typing expects the enum; the string value is identical
    code_challenge_method: "S256" as never,
  });
}

export async function finishAuth(code: string, state: string, userId: string) {
  const st = await q1<{ code_verifier: string; user_id: string }>(
    "DELETE FROM oauth_states WHERE state=$1 AND created_at > now() - interval '1 hour' RETURNING code_verifier, user_id",
    [state],
  );
  if (!st || st.user_id !== userId) throw new HttpError(400, "Сессия авторизации Google устарела. Попробуйте подключить ещё раз.");
  const client = oauthClient();
  const { tokens } = await client.getToken({ code, codeVerifier: st.code_verifier });
  const granted = (tokens.scope || "").split(" ");
  if (!granted.includes("https://www.googleapis.com/auth/drive")) {
    throw new HttpError(400, "Не выдано разрешение на Google Drive. Подключите ещё раз и отметьте доступ к Drive.");
  }
  client.setCredentials(tokens);
  let email: string | null = null;
  try {
    const info = await oauth2Api({ version: "v2", auth: client }).userinfo.get();
    email = info.data.email ?? null;
  } catch {
    /* optional */
  }
  const cur = await getConnection();
  const refresh = tokens.refresh_token ? encrypt(tokens.refresh_token) : cur.refresh_token_enc;
  if (!refresh) throw new HttpError(400, "Google не вернул refresh token. Отзовите доступ приложения в аккаунте Google и подключите снова.");
  await q(
    `UPDATE google_connections SET google_email=$1, scopes=$2, refresh_token_enc=$3, access_token_enc=$4, access_expires_at=$5,
       status='connected', last_error=NULL, connected_at=now(), updated_at=now() WHERE id=1`,
    [email, tokens.scope || "", refresh, tokens.access_token ? encrypt(tokens.access_token) : null, tokens.expiry_date ? new Date(tokens.expiry_date) : null],
  );
  await audit(userId, "google.connect", "google", "", { email });
  return { email };
}

export async function disconnect(userId: string) {
  const cur = await getConnection();
  if (cur.refresh_token_enc) {
    try {
      await oauthClient().revokeToken(decrypt(cur.refresh_token_enc));
    } catch {
      /* token may already be revoked */
    }
  }
  await q(
    "UPDATE google_connections SET refresh_token_enc=NULL, access_token_enc=NULL, access_expires_at=NULL, status='disconnected', updated_at=now() WHERE id=1",
  );
  await audit(userId, "google.disconnect", "google", "", {});
}

export async function markError(e: unknown) {
  const msg = (e as Error)?.message || String(e);
  const revoked = /invalid_grant|unauthorized_client|Token has been expired or revoked/i.test(msg);
  await q("UPDATE google_connections SET status=$1, last_error=$2, updated_at=now() WHERE id=1", [revoked ? "revoked" : "connected", msg.slice(0, 1000)]);
  return revoked;
}

/** Authorized client with automatic access-token refresh (new tokens are persisted encrypted). */
export async function authedClient(): Promise<OAuth2Client> {
  const cur = await getConnection();
  if (cur.status === "revoked") throw new HttpError(401, "Доступ к Google Drive отозван. Переподключите Google Drive в разделе «Google Drive».");
  if (!cur.refresh_token_enc) throw new HttpError(400, "Google Drive не подключён");
  const client = oauthClient();
  const creds: Credentials = { refresh_token: decrypt(cur.refresh_token_enc) };
  if (cur.access_token_enc && cur.access_expires_at) {
    creds.access_token = decrypt(cur.access_token_enc);
    creds.expiry_date = new Date(cur.access_expires_at).getTime();
  }
  client.setCredentials(creds);
  client.on("tokens", (t) => {
    if (t.access_token) {
      q("UPDATE google_connections SET access_token_enc=$1, access_expires_at=$2, updated_at=now() WHERE id=1", [
        encrypt(t.access_token),
        t.expiry_date ? new Date(t.expiry_date) : null,
      ]).catch(() => {});
    }
    if (t.refresh_token) q("UPDATE google_connections SET refresh_token_enc=$1 WHERE id=1", [encrypt(t.refresh_token)]).catch(() => {});
  });
  return client;
}

/** Live check: refresh token works and Drive answers. */
export async function checkConnection() {
  const cur = await getConnection();
  if (!googleConfigured()) return { configured: false, status: "not_configured" as const };
  if (!cur.refresh_token_enc) return { configured: true, status: cur.status };
  try {
    const auth = await authedClient();
    const about = await driveApi({ version: "v3", auth }).about.get({ fields: "user(emailAddress,displayName),storageQuota(limit,usage)" });
    await q("UPDATE google_connections SET status='connected', last_error=NULL, updated_at=now() WHERE id=1");
    return { configured: true, status: "connected" as const, email: about.data.user?.emailAddress, name: about.data.user?.displayName };
  } catch (e) {
    const revoked = await markError(e);
    return { configured: true, status: revoked ? ("revoked" as const) : ("error" as const), error: (e as Error).message };
  }
}
