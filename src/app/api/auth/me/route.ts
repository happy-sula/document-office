import { api } from "@/server/http";
import { usersCount } from "@/server/auth";
import { googleConfigured } from "@/server/env";

export const GET = api(async (_req, { user }) => {
  const n = await usersCount();
  return { user: user ? { id: user.id, email: user.email, name: user.name, role: user.role } : null, needsSetup: n === 0, googleConfigured: googleConfigured() };
}, { public: true });
