import { api } from "@/server/http";
import { checkConnection, getConnection } from "@/server/google/oauth";
import { env } from "@/server/env";

export const GET = api(async (req) => {
  const c = await getConnection();
  const live = req.nextUrl.searchParams.get("check") === "1" ? await checkConnection() : null;
  return {
    status: live?.status ?? c.status,
    live,
    email: c.google_email,
    scopes: c.scopes,
    root: c.root_folder_id ? { id: c.root_folder_id, name: c.root_folder_name } : null,
    registry: c.registry_spreadsheet_id ? { id: c.registry_spreadsheet_id, sheet: c.registry_sheet_name, columns: c.registry_columns } : null,
    lastSync: c.last_sync_at,
    lastResult: c.last_sync_result,
    lastError: c.last_error,
    connectedAt: c.connected_at,
    redirectUri: env.googleRedirectUri,
    configured: Boolean(env.googleClientId && env.googleClientSecret),
  };
});
