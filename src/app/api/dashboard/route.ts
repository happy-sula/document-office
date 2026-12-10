import { api } from "@/server/http";
import { dashboard } from "@/server/documents";
import { getConnection } from "@/server/google/oauth";
import { googleConfigured } from "@/server/env";

export const GET = api(async () => {
  const d = await dashboard();
  const c = await getConnection();
  return {
    ...d,
    google: {
      configured: googleConfigured(),
      status: c.status,
      email: c.google_email,
      root: c.root_folder_name,
      lastSync: c.last_sync_at,
      lastResult: c.last_sync_result,
      registry: Boolean(c.registry_spreadsheet_id),
      lastError: c.last_error,
    },
  };
});
