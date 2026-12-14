import { api } from "@/server/http";
import { ensureMigrated, pool } from "@/server/db";
import { integrityCheck } from "@/server/backup";

export const GET = api(async () => {
  await ensureMigrated();
  return integrityCheck(pool());
});
