import { z } from "zod";
import { api, body } from "@/server/http";
import { q } from "@/server/db";
import { audit } from "@/server/audit";
import { CAPABILITIES, DEFAULT_PERMISSIONS, ROLE_IDS, loadPermissions } from "@/server/permissions";

export const GET = api(async () => ({
  capabilities: CAPABILITIES.map((c) => ({ id: c.id, label: c.label, default: c.min, fixed: "fixed" in c })),
  permissions: await loadPermissions(),
}));

/** Owner only (see permissions.ts). Body: {capability: role}. Owner always keeps full access. */
export const PUT = api(async (req, { user }) => {
  const raw = z.record(z.string(), z.enum(ROLE_IDS)).parse(await body(req));
  const value: Record<string, string> = {};
  for (const c of CAPABILITIES) if (!("fixed" in c) && raw[c.id] && raw[c.id] !== DEFAULT_PERMISSIONS[c.id]) value[c.id] = raw[c.id];
  const before = await loadPermissions();
  await q("INSERT INTO app_settings(key, value) VALUES ('role_permissions', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [value]);
  await audit(user.id, "permissions.update", "system", "", { before, after: await loadPermissions() });
  return loadPermissions();
});
