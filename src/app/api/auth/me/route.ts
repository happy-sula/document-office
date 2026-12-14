import { api } from "@/server/http";
import { usersCount } from "@/server/auth";
import { googleConfigured } from "@/server/env";
import { CAPABILITIES, can, loadPermissions } from "@/server/permissions";

export const GET = api(async (_req, { user }) => {
  const n = await usersCount();
  let caps: Record<string, boolean> = {};
  if (user) {
    const perms = await loadPermissions();
    caps = Object.fromEntries(CAPABILITIES.map((c) => [c.id, can(user.role, c.id, perms)]));
  }
  return {
    user: user ? { id: user.id, email: user.email, name: user.name, role: user.role } : null,
    caps,
    needsSetup: n === 0,
    googleConfigured: googleConfigured(),
  };
}, { public: true });
